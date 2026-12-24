# Built from the repository root after the jar: mvn -f backend/pom.xml -pl :remote-server -am package -DskipTests
FROM eclipse-temurin:25-jre AS start
COPY remote/deploy/shifting-server /usr/local/bin/shifting-server
COPY remote/server/target/shifting-server.jar /tmp/shifting-server.jar
# Java keeps what one start loads and links, so every start after it takes half as long. This one has nobody's settings or data, and
# a small machine's collector, which bigger ones can use the result with too.
RUN java -Djarmode=tools -jar /tmp/shifting-server.jar extract --destination /app \
  && SHIFTING_SERVER_ADMIN=admin@example.com SHIFTING_SERVER_DATA=/tmp/data \
    JDK_JAVA_OPTIONS="-XX:+UseSerialGC -XX:AOTCacheOutput=/app/start.aot -Dspring.context.exit=onRefresh" shifting-server > /tmp/log 2>&1 \
  && test -s /app/start.aot || { cat /tmp/log; exit 1; }

FROM eclipse-temurin:25-jre
RUN useradd --system --home-dir /data shifting && mkdir -p /data && chown shifting /data
COPY --from=start /app /app
COPY remote/deploy/shifting-server /usr/local/bin/shifting-server
ENV SHIFTING_SERVER_DATA=/data
VOLUME /data
USER shifting
EXPOSE 8080
ENTRYPOINT ["shifting-server"]
