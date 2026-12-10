// Git History's host backend exposes repository routes through a fixed
// program executed in the project container.
package main

import (
	appAPI "futrx.local/catalog/applications/git-history/backend/api"
	"futrx.local/catalog/applications/git-history/backend/containerio"

	"github.com/futrx-com/remote.futrx.com/pkg/applications/rpc"
)

func main() {
	rpc.Serve(appAPI.New(containerio.Run))
}
