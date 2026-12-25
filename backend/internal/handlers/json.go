package handlers

import (
	"encoding/json"
	"log"
	"net/http"
	"reflect"
)

// writeJSON encodes v as the response body, logging encode failures since the
// response headers have usually already been written by the caller. A nil
// slice is sent as [], not null: clients iterate over lists. Lists nested in
// v are the caller's to initialize.
func writeJSON(w http.ResponseWriter, v interface{}) {
	if rv := reflect.ValueOf(v); rv.Kind() == reflect.Slice && rv.IsNil() {
		v = []struct{}{}
	}
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Printf("Failed to encode JSON response: %v", err)
	}
}
