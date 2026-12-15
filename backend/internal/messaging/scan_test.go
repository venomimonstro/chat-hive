package messaging

import (
	"bytes"
	"encoding/binary"
	"io"
	"net"
	"testing"
)

func TestScanner(t *testing.T) {
	for _, reply := range []string{"stream: OK\x00", "stream: FOUND\x00", "stream: ERROR\x00", ""} {
		ln, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		payload := bytes.Repeat([]byte{22}, 90000)
		go func() {
			c, e := ln.Accept()
			if e != nil {
				return
			}
			defer c.Close()
			head := make([]byte, 10)
			if _, e = io.ReadFull(c, head); e != nil || string(head) != "zINSTREAM\x00" {
				return
			}
			var buf bytes.Buffer
			for {
				var size uint32
				if binary.Read(c, binary.BigEndian, &size) != nil {
					return
				}
				if size == 0 {
					break
				}
				if _, e = io.CopyN(&buf, c, int64(size)); e != nil {
					return
				}
			}
			if bytes.Equal(buf.Bytes(), payload) {
				io.WriteString(c, reply)
			}
		}()
		ok := scanDownload(t.Context(), ln.Addr().String(), payload)
		ln.Close()
		if ok != (reply == "stream: OK\x00") {
			t.Fatal("unexpected verdict")
		}
	}
}
