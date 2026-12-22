module github.com/kuleshov-aleksei/orbital/official-bots/hltb

go 1.27.0

toolchain go1.27.4

require (
	github.com/forbiddencoding/howlongtobeat v0.0.0-20261017173411-e9446045bef0
	github.com/kuleshov-aleksei/orbital/official-bots/orbitalbot-go/v3 v3.0.0
)

require (
	github.com/gorilla/websocket v1.5.4-0.20250319132907-e064f32e3674 // indirect
	golang.org/x/net v0.55.0 // indirect
)

replace github.com/kuleshov-aleksei/orbital/official-bots/orbitalbot-go/v3 => ../orbitalbot-go
