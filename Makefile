EXECUTABLE := wattpilot-exporter
GO := go
.DEFAULT_GOAL := build
.PHONY: build build-static run clean test docker-build docker-run lint govulncheck

build:
	$(GO) build -o $(EXECUTABLE) ./cmd/server

build-static:
	$(GO) run ./cmd/static -out dist

run:
	$(GO) run ./cmd/server

test:
	$(GO) test ./...
	node --test tests/*.test.cjs

clean:
	rm -f $(EXECUTABLE)

docker-build:
	docker build -t jetzlstorfer/wattpilot-exporter:local .

docker-run:
	docker run --rm -p 8080:8080 jetzlstorfer/wattpilot-exporter:local

lint:
	golangci-lint run ./...

govulncheck:
	$(GO) run golang.org/x/vuln/cmd/govulncheck@latest ./...
