package webui

import (
	"embed"
	"io/fs"
)

// embedded holds the synced frontend build output. Fresh checkouts only contain
// assets/.gitkeep so the package still compiles without built assets.
//
//go:embed all:assets
var embedded embed.FS

// Assets returns the embedded frontend files rooted at assets/.
func Assets() fs.FS {
	sub, err := fs.Sub(embedded, "assets")
	if err != nil {
		panic(err)
	}
	return sub
}
