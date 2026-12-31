//go:build !windows

package main

// The macOS app owns its window. Other platforms run the local server directly.
func launchDesktop(port, entry string) {}
