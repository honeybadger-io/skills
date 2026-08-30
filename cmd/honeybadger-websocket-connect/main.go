package main

import (
	"bufio"
	"flag"
	"fmt"
	"log"
	"os"
	"time"

	"github.com/gorilla/websocket"
)

var version = "dev"

func main() {
	showVersion := flag.Bool("version", false, "print version and exit")
	once := flag.Bool("once", false, "print one event and exit")
	timeout := flag.Duration("timeout", 0, "exit after duration with no events (0 = wait forever)")
	flag.Parse()

	if *showVersion {
		fmt.Println(version)
		return
	}

	if flag.NArg() < 1 {
		fmt.Fprintln(os.Stderr, "usage: honeybadger-websocket-connect [--once] [--timeout 30s] <websocket-url>")
		os.Exit(1)
	}
	wsURL := flag.Arg(0)

	log.SetOutput(os.Stderr)
	log.SetFlags(log.Ltime)

	out := bufio.NewWriter(os.Stdout)
	defer out.Flush()

	for {
		err := connect(wsURL, out, *once, *timeout)
		if err == nil {
			return
		}
		if *once {
			log.Fatalf("connection error: %v", err)
		}
		log.Printf("disconnected: %v — reconnecting in 5s", err)
		time.Sleep(5 * time.Second)
	}
}

func connect(wsURL string, out *bufio.Writer, once bool, timeout time.Duration) error {
	conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		return fmt.Errorf("dial: %w", err)
	}
	defer conn.Close()
	log.Println("connected")

	if timeout > 0 {
		conn.SetReadDeadline(time.Now().Add(timeout))
	}

	for {
		_, msg, err := conn.ReadMessage()
		if err != nil {
			if timeout > 0 && isTimeout(err) {
				log.Println("timeout — no events received")
				os.Exit(2)
			}
			return fmt.Errorf("read: %w", err)
		}

		if len(msg) == 0 {
			if timeout > 0 {
				conn.SetReadDeadline(time.Now().Add(timeout))
			}
			continue
		}

		if timeout > 0 {
			conn.SetReadDeadline(time.Now().Add(timeout))
		}

		out.Write(msg)
		out.WriteByte('\n')
		out.Flush()

		if once {
			return nil
		}
	}
}

func isTimeout(err error) bool {
	if ne, ok := err.(interface{ Timeout() bool }); ok {
		return ne.Timeout()
	}
	return false
}
