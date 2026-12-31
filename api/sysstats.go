package main

import (
	"os/exec"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/shirou/gopsutil/v4/cpu"
	"github.com/shirou/gopsutil/v4/mem"
)

var reGPU = regexp.MustCompile(`"Device Utilization %"\s*=\s*(\d+)`)

// gpuPercent: macOS reads the IOAccelerator counters (no sudo needed); NVIDIA via nvidia-smi; otherwise unknown (-1).
func gpuPercent() (float64, string) {
	switch runtime.GOOS {
	case "darwin":
		out, err := exec.Command("ioreg", "-r", "-d", "1", "-w0", "-c", "IOAccelerator").Output()
		if err == nil {
			if m := reGPU.FindSubmatch(out); m != nil {
				v, _ := strconv.ParseFloat(string(m[1]), 64)
				return v, "Apple GPU"
			}
		}
	default:
		out, err := exec.Command("nvidia-smi", "--query-gpu=utilization.gpu", "--format=csv,noheader,nounits").Output()
		if err == nil {
			v, _ := strconv.ParseFloat(strings.TrimSpace(strings.Split(string(out), "\n")[0]), 64)
			return v, "NVIDIA GPU"
		}
	}
	return -1, ""
}

func (a *App) systemStats(c *fiber.Ctx) error {
	return c.JSON(hostStats())
}

func hostStats() fiber.Map {
	cp, _ := cpu.Percent(300*time.Millisecond, false)
	vm, _ := mem.VirtualMemory()
	g, gname := gpuPercent()
	res := fiber.Map{"cores": runtime.NumCPU(), "ramTotal": vm.Total, "ramUsed": vm.Used, "ramPercent": vm.UsedPercent, "gpuName": gname}
	if len(cp) > 0 {
		res["cpuPercent"] = cp[0]
	}
	if g >= 0 {
		res["gpuPercent"] = g
	}
	return res
}
