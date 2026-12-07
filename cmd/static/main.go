package main

import (
	"flag"
	"log"

	"github.com/jetzlstorfer/wattpilot-exporter/internal/handlers"
)

func main() {
	output := flag.String("out", "dist", "empty output directory for the static frontend")
	flag.Parse()
	if err := handlers.ExportStaticSite(*output, "templates", "static"); err != nil {
		log.Fatal(err)
	}
	log.Printf("Static frontend written to %s", *output)
}
