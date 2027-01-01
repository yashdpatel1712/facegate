"""Gate relay driver: sim (no hardware), serial (ESP32 on USB), http (ESP32 on Wi-Fi/LAN).
Test:  python relay.py sim
       python relay.py serial /dev/ttyUSB0      (Windows: COM3; needs: pip install pyserial)
       RELAY_TOKEN=... python relay.py http http://192.168.1.50
"""
import os, sys, urllib.request

def open_gate(mode="sim", target="", seconds=4):
    seconds = max(1, min(int(seconds), 10))
    if mode == "sim":
        print(f"[SIM] relay ON for {seconds}s")
    elif mode == "serial":
        import serial, time
        port = serial.Serial()
        port.port, port.baudrate, port.timeout = target, 115200, 3
        port.dtr = port.rts = False          # avoids resetting most ESP32 boards on open
        port.open()
        with port:
            time.sleep(0.2)
            port.reset_input_buffer()
            port.write(f"OPEN {seconds}\n".encode())
            if port.readline().strip() != b"OK":
                raise RuntimeError("relay did not reply OK")
    elif mode == "http":
        req = urllib.request.Request(f"{target.rstrip('/')}/open?seconds={seconds}", method="POST",
                                     headers={"X-Token": os.environ["RELAY_TOKEN"]})
        urllib.request.urlopen(req, timeout=3).close()
    else:
        raise ValueError("mode must be sim, serial or http")

if __name__ == "__main__":
    open_gate(*(sys.argv[1:3] or ["sim"]))
