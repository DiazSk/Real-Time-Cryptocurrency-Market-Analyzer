# Flink with the job baked in; both the JobManager and the TaskManager use this image.
FROM maven:3.9-eclipse-temurin-11 AS build
WORKDIR /job
COPY pom.xml .
RUN mvn -B -q dependency:go-offline
COPY src ./src
RUN mvn -B -q package -DskipTests

FROM flink:1.18.1-scala_2.12-java11
COPY --from=build /job/target/crypto-analyzer-flink-1.0.0.jar /opt/flink/usrlib/job.jar
COPY start.sh /opt/start.sh
ENTRYPOINT ["bash", "/opt/start.sh"]
