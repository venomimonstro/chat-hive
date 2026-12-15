package messaging

import (
	"bufio"
	"context"
	"encoding/binary"
	"io"
	"net"
	"time"
)

// clamd runs on a private service network. Fail closed on any ambiguous reply.
func scanDownload(ctx context.Context, address string, payload []byte) bool {
	d := net.Dialer{Timeout: 2 * time.Second}
	conn, err := d.DialContext(ctx, "tcp", address)
	if err != nil {
		return false
	}
	defer conn.Close()
	if conn.SetDeadline(time.Now().Add(12*time.Second)) != nil {
		return false
	}
	if _, err = io.WriteString(conn, "zINSTREAM\x00"); err != nil {
		return false
	}
	for len(payload) > 0 {
		n := min(len(payload), 65536)
		if binary.Write(conn, binary.BigEndian, uint32(n)) != nil {
			return false
		}
		if _, err = conn.Write(payload[:n]); err != nil {
			return false
		}
		payload = payload[n:]
	}
	if binary.Write(conn, binary.BigEndian, uint32(0)) != nil {
		return false
	}
	line, err := bufio.NewReader(io.LimitReader(conn, 1024)).ReadString(0)
	return err == nil && line == "stream: OK\x00"
}
