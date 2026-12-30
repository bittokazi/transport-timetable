FROM eclipse-temurin:21-jammy
EXPOSE 8081

ARG RELEASE_TAG=""
ARG CONFIG_ENV=""

RUN mkdir -p /app /static/cpanel

COPY ./backend-${RELEASE_TAG}.jar /app/app.jar
COPY ./info.json /app/info.json
COPY ./frontend/cpanel.hbs /static/cpanel.hbs
COPY ./frontend/cpanel/ /static/cpanel/

ENTRYPOINT ["java","-jar","/app/app.jar", "-config=/app/application.yaml"]
