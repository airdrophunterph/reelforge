package main

import (
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"strconv"
	"time"
)

// The Windows download uses the default browser as its desktop window.
func launchDesktop(port, entry string) {
	if os.Getenv("REELFORGE_NO_BROWSER") != "" {
		return
	}
	n, err := strconv.ParseUint(port, 10, 16)
	if err != nil {
		return
	}
	url := fmt.Sprintf("http://127.0.0.1:%d", n)
	if _, err := os.Stat(pythonPath()); err != nil {
		fmt.Println("Run Setup.cmd in the extracted folder before making videos.")
	}
	fmt.Println("Open", url, "and keep this window open. Press Ctrl+C to stop ReelForge.")
	go func() {
		client := &http.Client{Timeout: time.Second}
		for i := 0; i < 60; i++ {
			time.Sleep(250 * time.Millisecond)
			if r, err := client.Get(url + "/api/health"); err == nil {
				r.Body.Close()
				if r.StatusCode == 200 {
					exec.Command("rundll32.exe", "url.dll,FileProtocolHandler", url+entry).Run()
					return
				}
			}
		}
	}()
}
