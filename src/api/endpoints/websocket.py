"""
WebSocket Endpoint - Live Price Streaming with Redis Pub/Sub

Endpoint: WebSocket /ws/prices/{symbol}
Streams: Real-time price updates via Redis Pub/Sub (event-driven, not polling)

Message protocol (discriminated union on `type`):
    - connection    {type, message, symbol, timestamp, mode}
    - initial_data  {type, symbol, data: <candle>, timestamp}
    - price_update  {type, symbol, data: <candle>, timestamp}  (Pub/Sub crypto:updates)
    - trade         {type, symbol, id, price, size, taker_side, time}  (Pub/Sub crypto:trades, live tick)
    - keepalive     {type, timestamp, connections}             (every 30s idle)
    - pong          {type, timestamp}                          (response to client ping)

Both price_update and trade reach every symbol-specific subscriber for that
symbol AND every ALL subscriber (broadcast_to_symbol sends to both).

Client -> server: {type: "ping"} for liveness checks. All other client frames
are tolerated but ignored.
"""

import asyncio
import json
import logging
from datetime import datetime, timezone
from typing import Set

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from ..pubsub import pubsub_dispatcher
from ..registry import symbols_of

logger = logging.getLogger(__name__)

router = APIRouter(tags=["WebSocket"])


class ConnectionManager:
    """
    Manages WebSocket connections for real-time price streaming
    Enhanced with Redis Pub/Sub for event-driven updates
    """

    # A stalled client must not head-of-line-block every other client/symbol —
    # broadcast_to_symbol runs inside the single pub/sub dispatcher task.
    SEND_TIMEOUT_SECONDS = 2.0

    def __init__(self):
        # Store connections by symbol filter; per-symbol sets are added lazily in connect()
        self.connections: dict[str, Set[WebSocket]] = {"ALL": set()}
        self._closing: Set[asyncio.Task] = set()

    @property
    def total_connections(self) -> int:
        return sum(len(c) for c in self.connections.values())
    
    async def connect(self, websocket: WebSocket, symbol: str = "ALL"):
        """Accept new WebSocket connection"""
        await websocket.accept()
        
        symbol = symbol.upper()
        if symbol not in self.connections:
            self.connections[symbol] = set()
        
        self.connections[symbol].add(websocket)
        
        logger.info(f"✅ New WebSocket connection for {symbol}. "
                   f"Total: {self.total_connections} "
                   f"({symbol}: {len(self.connections[symbol])})")
    
    def disconnect(self, websocket: WebSocket, symbol: str = "ALL"):
        """Remove disconnected WebSocket"""
        symbol = symbol.upper()
        
        if symbol in self.connections and websocket in self.connections[symbol]:
            self.connections[symbol].remove(websocket)
            
            logger.info(f"❌ WebSocket disconnected for {symbol}. "
                       f"Total: {self.total_connections} "
                       f"({symbol}: {len(self.connections[symbol])})")
    
    async def send_personal_message(self, message: dict, websocket: WebSocket):
        """Send message to specific client"""
        try:
            await websocket.send_json(message)
        except Exception as e:
            logger.error(f"Error sending to client: {e}")
    
    async def broadcast_to_symbol(self, symbol: str, message: dict):
        """
        Broadcast message to all clients subscribed to a specific symbol, plus every
        ALL subscriber. Fans out concurrently with a per-send timeout so one stalled
        client can't head-of-line-block delivery to everyone else — this runs inside
        the single pub/sub dispatcher task, so a serial, unbounded await here would
        stall every symbol, not just this one.
        """
        symbol = symbol.upper()

        targets = set(self.connections.get("ALL", ())) | set(self.connections.get(symbol, ()))
        if not targets:
            return

        text = json.dumps(message, separators=(",", ":"))  # once, not once per client

        async def _send(connection):
            try:
                await asyncio.wait_for(connection.send_text(text), timeout=self.SEND_TIMEOUT_SECONDS)
                return None
            except Exception as e:
                logger.error(f"Error broadcasting to client: {e}")
                return connection

        results = await asyncio.gather(*(_send(c) for c in targets))
        disconnected = {c for c in results if c is not None}

        for conn in disconnected:
            for sym in self.connections:
                self.connections[sym].discard(conn)
            # Not awaited: a client that vanished never answers the closing handshake, and waiting out
            # its 10 s timeout here would freeze live prices for everyone else.
            task = asyncio.create_task(self._close(conn))
            self._closing.add(task)  # asyncio keeps only a weak reference to a running task
            task.add_done_callback(self._closing.discard)

        if disconnected:
            logger.info(f"Cleaned up {len(disconnected)} disconnected clients")
    
    async def _close(self, connection: WebSocket):
        try:
            await connection.close()
        except Exception as e:
            logger.debug(f"Error closing dropped client: {e}")

    async def handle_message(self, channel: str, data: dict):
        """
        Handler for Redis Pub/Sub messages (registered on pubsub_dispatcher below).
        Broadcasts to appropriate WebSocket clients based on symbol.
        """
        try:
            symbol = data.get("symbol", "UNKNOWN")

            if channel == "crypto:trades":
                message = {
                    "type": "trade",
                    "symbol": symbol,
                    **{key: data.get(key) for key in ("id", "price", "size", "taker_side", "time")},
                }
            else:  # crypto:updates — a candle
                message = {
                    "type": "price_update",
                    "symbol": symbol,
                    "data": data,
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                    "source": "redis_pubsub"
                }

            await self.broadcast_to_symbol(symbol, message)

            logger.debug(f"📡 Broadcasted {symbol} {message['type']} to WebSocket clients")

        except Exception as e:
            logger.error(f"Error handling Pub/Sub message: {e}")


# Global connection manager
manager = ConnectionManager()

# Redis Pub/Sub -> WebSocket bridge; database.lifespan starts/stops the listener task.
pubsub_dispatcher.add_handler(manager.handle_message)


@router.websocket("/ws/prices/{symbol}")
async def websocket_prices(websocket: WebSocket, symbol: str):
    """
    WebSocket endpoint for real-time price streaming via Redis Pub/Sub
    
    Args:
        websocket: WebSocket connection
        symbol: Cryptocurrency symbol (BTC, ETH, or 'all')
    
    Features:
        - Event-driven updates (no polling)
        - Sub-second latency
        - Automatic reconnection support
        - Connection health monitoring
    
    Usage (JavaScript):
        const ws = new WebSocket('ws://localhost:8000/ws/prices/BTC');
        ws.onmessage = (event) => {
            const data = JSON.parse(event.data);
            console.log('Price update:', data);
        };
    """
    
    # Normalize symbol
    symbol = symbol.upper()
    
    # Validate symbol
    if symbol != "ALL" and symbol not in symbols_of(websocket):
        await websocket.close(code=1008, reason=f"Invalid symbol: {symbol}")
        return
    
    # Accept connection
    await manager.connect(websocket, symbol)
    
    try:
        # Send welcome message
        welcome_msg = {
            "type": "connection",
            "message": f"Connected to {symbol} price stream (Pub/Sub mode)",
            "symbol": symbol,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "mode": "event_driven"
        }
        await websocket.send_json(welcome_msg)
        
        # Send initial data from Redis cache. WS handlers don't have a Request,
        # so reach into app.state directly (get_redis() is a FastAPI dependency
        # that injects request, which isn't available here). The shared client
        # is redis.asyncio, so .get() must be awaited.
        redis_client = websocket.app.state.redis
        symbols = list(symbols_of(websocket)) if symbol == "ALL" else [symbol]

        for sym in symbols:
            redis_key = f"crypto:{sym}:latest"
            cached_data = await redis_client.get(redis_key)

            if cached_data:
                data = json.loads(cached_data)

                initial_msg = {
                    "type": "initial_data",
                    "symbol": sym,
                    "data": data,
                    "timestamp": datetime.now(timezone.utc).isoformat()
                }
                await websocket.send_json(initial_msg)
        
        # Keep connection alive and handle incoming messages
        # Real updates are pushed via Pub/Sub handler (no polling needed!)
        while True:
            try:
                # Wait for client messages (ping/pong, etc.)
                data = await asyncio.wait_for(websocket.receive_text(), timeout=30.0)
                
                # Handle client messages if needed
                try:
                    client_msg = json.loads(data)
                    
                    # Handle ping
                    if client_msg.get("type") == "ping":
                        await websocket.send_json({
                            "type": "pong",
                            "timestamp": datetime.now(timezone.utc).isoformat()
                        })
                
                except json.JSONDecodeError:
                    pass  # Ignore invalid JSON
                
            except asyncio.TimeoutError:
                # Send keepalive ping
                try:
                    await websocket.send_json({
                        "type": "keepalive",
                        "timestamp": datetime.now(timezone.utc).isoformat(),
                        "connections": manager.total_connections
                    })
                except Exception:
                    break  # Connection closed
            
    except WebSocketDisconnect:
        manager.disconnect(websocket, symbol)
        logger.info(f"WebSocket disconnected for {symbol}")
    
    except Exception as e:
        logger.error(f"WebSocket error: {e}")
        manager.disconnect(websocket, symbol)


@router.get("/ws/test")
async def websocket_test_page():
    """
    HTML test page for WebSocket connection (Pub/Sub mode)
    """
    html_content = """
    <!DOCTYPE html>
    <html>
        <head>
            <title>WebSocket Test - Crypto Prices (Pub/Sub)</title>
            <style>
                body { font-family: Arial, sans-serif; padding: 20px; background: #1a1a1a; color: #fff; }
                h1 { color: #4CAF50; }
                #messages { 
                    border: 1px solid #444; 
                    height: 500px; 
                    overflow-y: scroll; 
                    padding: 10px; 
                    background: #2a2a2a;
                    margin: 20px 0;
                }
                .message { 
                    margin: 5px 0; 
                    padding: 10px; 
                    background: #333; 
                    border-radius: 5px;
                    border-left: 4px solid #4CAF50;
                }
                .message.connection { border-left-color: #2196F3; }
                .message.error { border-left-color: #f44336; }
                .message.initial { border-left-color: #FF9800; }
                button { 
                    padding: 12px 24px; 
                    margin: 5px; 
                    font-size: 16px; 
                    border: none;
                    border-radius: 5px;
                    cursor: pointer;
                    background: #4CAF50;
                    color: white;
                    font-weight: bold;
                }
                button:hover { background: #45a049; }
                button.disconnect { background: #f44336; }
                button.disconnect:hover { background: #da190b; }
                .status { 
                    display: inline-block;
                    padding: 5px 10px;
                    border-radius: 3px;
                    font-weight: bold;
                    margin-left: 10px;
                }
                .status.connected { background: #4CAF50; }
                .status.disconnected { background: #f44336; }
                .badge { 
                    background: #2196F3;
                    padding: 2px 8px;
                    border-radius: 3px;
                    font-size: 12px;
                    font-weight: bold;
                }
            </style>
        </head>
        <body>
            <h1>🪙 Crypto Price WebSocket Test <span class="badge">Pub/Sub Mode</span></h1>
            <p>Event-driven updates via Redis Pub/Sub (no polling!)</p>
            <p>Status: <span class="status disconnected" id="status">Disconnected</span></p>
            <div>
                <button onclick="connectBTC()">Connect BTC</button>
                <button onclick="connectETH()">Connect ETH</button>
                <button onclick="connectAll()">Connect ALL</button>
                <button onclick="sendPing()">Send Ping</button>
                <button class="disconnect" onclick="disconnect()">Disconnect</button>
                <button onclick="clearMessages()">Clear Messages</button>
            </div>
            <div id="messages"></div>
            
            <script>
                let ws = null;
                let messageCount = 0;
                
                function updateStatus(connected) {
                    const status = document.getElementById('status');
                    if (connected) {
                        status.textContent = 'Connected';
                        status.className = 'status connected';
                    } else {
                        status.textContent = 'Disconnected';
                        status.className = 'status disconnected';
                    }
                }
                
                function connectBTC() { connect('BTC'); }
                function connectETH() { connect('ETH'); }
                function connectAll() { connect('ALL'); }
                
                function connect(symbol) {
                    if (ws) ws.close();
                    
                    ws = new WebSocket(`ws://localhost:8000/ws/prices/${symbol}`);
                    
                    ws.onopen = () => {
                        updateStatus(true);
                        addMessage('✅ Connected to ' + symbol + ' stream (Pub/Sub mode)', 'connection');
                    };
                    
                    ws.onmessage = (event) => {
                        const data = JSON.parse(event.data);
                        messageCount++;
                        
                        let className = 'message';
                        if (data.type === 'connection') className += ' connection';
                        else if (data.type === 'initial_data') className += ' initial';
                        else if (data.type === 'error') className += ' error';
                        
                        addMessage(`[${messageCount}] ${JSON.stringify(data, null, 2)}`, className);
                    };
                    
                    ws.onerror = (error) => {
                        addMessage('❌ Error: ' + error, 'error');
                    };
                    
                    ws.onclose = () => {
                        updateStatus(false);
                        addMessage('❌ Disconnected', 'connection');
                    };
                }
                
                function sendPing() {
                    if (ws && ws.readyState === WebSocket.OPEN) {
                        ws.send(JSON.stringify({type: 'ping'}));
                        addMessage('📤 Sent ping', 'connection');
                    } else {
                        alert('Not connected!');
                    }
                }
                
                function disconnect() {
                    if (ws) {
                        ws.close();
                        ws = null;
                    }
                }
                
                function clearMessages() {
                    document.getElementById('messages').innerHTML = '';
                    messageCount = 0;
                }
                
                function addMessage(msg, className = 'message') {
                    const div = document.createElement('div');
                    div.className = className;
                    div.innerHTML = '<strong>' + new Date().toLocaleTimeString() + '</strong><br>' + 
                                    '<pre>' + msg + '</pre>';
                    const container = document.getElementById('messages');
                    container.appendChild(div);
                    container.scrollTop = container.scrollHeight;
                }
            </script>
        </body>
    </html>
    """
    from fastapi.responses import HTMLResponse
    return HTMLResponse(content=html_content)


@router.get("/ws/stats")
async def websocket_stats():
    """
    Get WebSocket connection statistics
    """
    return {
        "total_connections": manager.total_connections,
        "connections_by_symbol": {
            symbol: len(connections) 
            for symbol, connections in manager.connections.items()
        },
        "pubsub_active": pubsub_dispatcher.is_running,
        "mode": "event_driven_pubsub"
    }
