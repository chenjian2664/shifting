# Built from the repository root after the jar: mvn -f backend/pom.xml -pl :remote-server -am package -DskipTests
FROM eclipse-temurin:25-jre-alpine@sha256:69c2a26e9894016e274c880fa542956d005b3755f84db765145185e87405bd89 AS runtime
RUN apk --no-cache upgrade

FROM runtime AS start
COPY remote/deploy/shifting-server /usr/local/bin/shifting-server
COPY remote/server/target/shifting-server.jar /tmp/shifting-server.jar
# Java keeps what one start loads and links, so every start after it takes half as long. This one has nobody's settings or data, and
# a small machine's collector, which bigger ones can use the result with too.
RUN java -Djarmode=tools -jar /tmp/shifting-server.jar extract --destination /app \
  && SHIFTING_SERVER_ADMIN=admin@example.com SHIFTING_SERVER_DATA=/tmp/data \
    JDK_JAVA_OPTIONS="-XX:+UseSerialGC -XX:AOTCacheOutput=/app/start.aot -Dspring.context.exit=onRefresh" shifting-server > /tmp/log 2>&1 \
  && test -s /app/start.aot || { cat /tmp/log; exit 1; }
# The launcher's private umask applies to the build, too. Only the image's class cache is shared.
RUN chmod 0444 /app/start.aot

# What the server runs on beside Java: the C library, and a small shell for its launcher. The rest of Alpine would only wait there for its
# next security hole. Their entries in the package list come along, so that a scan knows what's inside.
FROM runtime AS system
# Keep the previous server's numeric owner for existing private database and key files. The five digits clear the group bit adduser sets.
RUN apk --no-cache add dash && addgroup -S shifting && adduser -S -D -u 999 -G shifting -h /data shifting && chmod 00700 /data
RUN set -o pipefail && mkdir -p /system/bin /system/lib/apk/db \
  && { apk info -qL musl dash alpine-release | grep . && printf '%s\n' data etc/group etc/passwd tmp; } | tar -cT - | tar -xC /system \
  && ln -s /usr/bin/dash /system/bin/sh \
  && awk -v RS= -v ORS='\n\n' '/\nP:(musl|dash|alpine-release)\n/' /lib/apk/db/installed > /system/lib/apk/db/installed

FROM scratch
COPY --from=system /system /
COPY --from=runtime /opt/java/openjdk /opt/java/openjdk
COPY --from=start /app /app
COPY remote/deploy/shifting-server /usr/local/bin/shifting-server
ENV JAVA_HOME=/opt/java/openjdk PATH=/opt/java/openjdk/bin:/usr/local/bin:/usr/bin:/bin LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
ENV SHIFTING_SERVER_DATA=/data
VOLUME /data
USER shifting
RUN test -r /app/start.aot
EXPOSE 8080
ENTRYPOINT ["shifting-server"]
