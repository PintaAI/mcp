# Agent Setup Guide for Remote MCP

This guide explains how to configure your agent to use the MCP HTTP Proxy.

## Server Endpoints (Standard MCP SSE Transport)

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/sse` | GET | Establish SSE connection (returns endpoint URL) |
| `/message?sessionId=xxx` | POST | Send JSON-RPC messages |
| `/health` | GET | Health check (no auth) |

## Step 1: Start the Server

```bash
npm install
npm run build
npm start
```

The server will run on:
- **Local**: `http://localhost:3000`
- **Network**: `http://0.0.0.0:3000` (accessible via Tailscale/LAN IP)

## Step 2: Configure Authentication

Generate an API key:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Add it to `.env`:
```
MCP_API_KEY=your-generated-api-key-here
```

## Step 3: Expose via Tailscale (Recommended)

```bash
tailscale serve --bg --http 3000
```

Or use your Tailscale IP directly:
- Find your IP: `tailscale status`
- Access at: `http://your-tailscale-ip:3000`

## Step 4: Configure Your Agent

### For OpenCode / Agents using SSE Transport

```json
{
  "mcpServers": {
    "browser-remote": {
      "url": "http://your-tailscale-ip:3000/sse",
      "headers": {
        "Authorization": "Bearer your-api-key"
      }
    }
  }
}
```

### For Roo Code / Cline (VS Code Extension)

Edit your MCP settings file (usually at `~/.roo/mcp.json` or in VS Code settings):

```json
{
  "mcpServers": {
    "browser-remote": {
      "url": "http://your-tailscale-ip:3000/sse",
      "headers": {
        "Authorization": "Bearer your-api-key"
      }
    }
  }
}
```

### For Claude Desktop

Edit `~/AppData/Roaming/Claude/claude_desktop_config.json` (Windows) or `~/Library/Application Support/Claude/claude_desktop_config.json` (Mac):

```json
{
  "mcpServers": {
    "browser-remote": {
      "url": "http://your-tailscale-ip:3000/sse",
      "headers": {
        "Authorization": "Bearer your-api-key"
      }
    }
  }
}
```

## Step 5: Test the Connection

From another machine on your network:

```bash
# Health check (no auth required)
curl http://your-tailscale-ip:3000/health

# Expected response:
# {"status":"healthy","sessions":0,"uptime":...,"transport":"sse","endpoints":{...}}
```

## How the SSE Transport Works

1. **Client connects to `/sse`** - Server creates session and returns endpoint URL
2. **Server sends `endpoint` event** - Contains `/message?sessionId=xxx` URL
3. **Client POSTs JSON-RPC to `/message`** - Messages forwarded to MCP process
4. **Server sends `message` events** - MCP responses streamed via SSE

## Available Tools

Once connected, your agent will have access to all `@browsermcp/mcp` tools:

- `browser_navigate` - Navigate to URLs
- `browser_screenshot` - Take screenshots
- `browser_click` - Click elements
- `browser_type` - Type text
- `browser_evaluate` - Run JavaScript
- And more browser automation tools...

## Alternative: Public Tunneling

If you need public access (not recommended for private use):

### ngrok
```bash
ngrok http 3000
```

### Cloudflare Tunnel
```bash
cloudflared tunnel --url http://localhost:3000
```

## Troubleshooting

### Connection Refused
- Ensure server is running: `curl http://localhost:3000/health`
- Check Tailscale connectivity: `tailscale status`

### Authentication Failed
- Check the API key in `.env` matches your request header
- Ensure "Bearer " prefix is included in Authorization header

### SSE Not Working
- Ensure you're connecting to `/sse` endpoint (not just base URL)
- Check that Authorization header is sent with GET request too

## Security Notes

1. **Keep your API key secret** - Never commit it to version control
2. **Tailscale is private** - Only devices on your tailnet can access the server
3. **Rotate keys periodically** - Generate a new key regularly
4. **Monitor sessions** - Check active sessions at `/sessions` endpoint