package admin

import (
	"encoding/json"
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/http"
)

func (h *HTTPHandler) RegisterGroupPolicy(m *http.ServeMux, pool *pgxpool.Pool) {
	read := func(w http.ResponseWriter, r *http.Request) {
		var enabled bool
		if pool.QueryRow(r.Context(), "SELECT enabled FROM group_policy").Scan(&enabled) != nil {
			w.WriteHeader(503)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, 200, map[string]bool{"enabled": enabled})
	}
	m.HandleFunc("GET /api/v1/me/group-policy", read)
	admin := func(w http.ResponseWriter, r *http.Request) {
		p, ok := h.privilegedPrincipal(w, r, "owner")
		if !ok {
			return
		}
		if r.Method == "PUT" {
			var body struct {
				Enabled *bool `json:"enabled"`
			}
			if json.NewDecoder(http.MaxBytesReader(w, r.Body, 128)).Decode(&body) != nil || body.Enabled == nil {
				w.WriteHeader(400)
				return
			}
			if _, err := pool.Exec(r.Context(), "UPDATE group_policy SET enabled=$1", *body.Enabled); err != nil {
				w.WriteHeader(503)
				return
			}
			h.audit(r, p, "group_policy_update", "integration", "groups", fmt.Sprintf("enabled=%t", *body.Enabled))
		}
		read(w, r)
	}
	m.HandleFunc("GET /api/v1/admin/group-policy", admin)
	m.HandleFunc("PUT /api/v1/admin/group-policy", admin)
}
