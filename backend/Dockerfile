# syntax=docker/dockerfile:1.7
FROM golang:1.24-alpine AS build
WORKDIR /src
RUN apk add --no-cache ca-certificates tzdata
COPY go.mod go.sum ./
RUN go mod download
COPY . .
# Migrations are read by the unprivileged runtime, even after a restrictive checkout umask.
RUN chmod 0755 /src/migrations && chmod 0644 /src/migrations/*.sql
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags='-s -w' -o /out/chat-api ./cmd/api \
 && CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags='-s -w' -o /out/chat-migrate ./cmd/migrate \
 && CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags='-s -w' -o /out/chat-adminctl ./cmd/adminctl

FROM scratch
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=build /usr/share/zoneinfo /usr/share/zoneinfo
COPY --from=build /out/chat-api /chat-api
COPY --from=build /out/chat-migrate /chat-migrate
COPY --from=build /out/chat-adminctl /chat-adminctl
COPY --from=build /src/migrations /migrations
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/chat-api"]
