import express, { Request, Response } from 'express';
import cors from 'cors';
import { spawn, ChildProcess } from 'child_process';
import { v4 as uuidv4 } from 'uuid';
import dotenv from 'dotenv';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const API_KEY = process.env.MCP_API_KEY;

// Middleware
app.use(cors());
app.use(express.json());

// Authentication middleware
function authenticate(req: Request, res: Response, next: Function) {
  if (!API_KEY) {
    return next(); // No auth if no key configured
  }
  
  const authHeader = req.headers.authorization;
  const token = authHeader?.replace('Bearer ', '');
  
  if (!token || token !== API_KEY) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  
  next();
}

// Store active MCP sessions
const sessions = new Map<string, MCPSession>();

interface MCPSession {
  id: string;
  process: ChildProcess;
  createdAt: Date;
  lastActivity: Date;
  sseResponse?: Response;
}

// Spawn MCP server process
function spawnMCPServer(): ChildProcess {
  const mcpCommand = process.env.MCP_COMMAND || 'npx';
  const mcpArgs = process.env.MCP_ARGS 
    ? JSON.parse(process.env.MCP_ARGS) 
    : ['@browsermcp/mcp@latest'];
  
  console.log(`Spawning MCP server: ${mcpCommand} ${mcpArgs.join(' ')}`);
  
  const child = spawn(mcpCommand, mcpArgs, {
    stdio: ['pipe', 'pipe', 'pipe'],
    shell: true
  });
  
  child.stderr?.on('data', (data) => {
    console.error(`[MCP stderr] ${data.toString()}`);
  });
  
  child.on('close', (code) => {
    console.log(`MCP process exited with code ${code}`);
  });
  
  return child;
}

// Standard MCP SSE endpoint - GET /sse
// This follows the MCP HTTP transport specification
app.get('/sse', authenticate, async (req: Request, res: Response) => {
  try {
    const sessionId = uuidv4();
    const mcpProcess = spawnMCPServer();
    
    const session: MCPSession = {
      id: sessionId,
      process: mcpProcess,
      createdAt: new Date(),
      lastActivity: new Date(),
      sseResponse: res
    };
    
    sessions.set(sessionId, session);
    console.log(`Created SSE session: ${sessionId}`);
    
    // Set up SSE headers
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    
    // Send the endpoint event with the message URL
    // This tells the client where to POST messages
    const messageEndpoint = `/message?sessionId=${sessionId}`;
    res.write(`event: endpoint\ndata: ${messageEndpoint}\n\n`);
    
    // Forward MCP stdout to SSE as message events
    mcpProcess.stdout?.on('data', (data) => {
      session.lastActivity = new Date();
      const lines = data.toString().split('\n').filter((line: string) => line.trim());
      for (const line of lines) {
        res.write(`event: message\ndata: ${line}\n\n`);
      }
    });
    
    // Handle client disconnect
    req.on('close', () => {
      console.log(`Client disconnected from session: ${sessionId}`);
      mcpProcess.kill();
      sessions.delete(sessionId);
    });
    
  } catch (error) {
    console.error('Failed to create SSE session:', error);
    res.status(500).json({ error: 'Failed to create session' });
  }
});

// Standard MCP message endpoint - POST /message
// Client sends JSON-RPC messages here
app.post('/message', authenticate, async (req: Request, res: Response) => {
  const sessionId = req.query.sessionId as string;
  
  if (!sessionId) {
    return res.status(400).json({ error: 'Missing sessionId query parameter' });
  }
  
  const session = sessions.get(sessionId);
  
  if (!session) {
    return res.status(404).json({ error: 'Session not found' });
  }
  
  try {
    // Send the JSON-RPC message to the MCP process stdin
    const message = JSON.stringify(req.body) + '\n';
    session.process.stdin?.write(message);
    session.lastActivity = new Date();
    
    // Acknowledge the message was received
    res.status(202).json({ accepted: true });
  } catch (error) {
    console.error('Failed to send message:', error);
    res.status(500).json({ error: 'Failed to send message' });
  }
});

// Health check (no auth required)
app.get('/health', (req: Request, res: Response) => {
  res.json({ 
    status: 'healthy', 
    sessions: sessions.size,
    uptime: process.uptime(),
    transport: 'sse',
    endpoints: {
      sse: '/sse (GET - establishes SSE connection)',
      message: '/message?sessionId=xxx (POST - send JSON-RPC messages)'
    }
  });
});

// List sessions (auth required)
app.get('/sessions', authenticate, (req: Request, res: Response) => {
  const sessionList = Array.from(sessions.values()).map(s => ({
    id: s.id,
    createdAt: s.createdAt,
    lastActivity: s.lastActivity
  }));
  
  res.json({ sessions: sessionList });
});

// Start server
app.listen(Number(PORT), HOST, () => {
  console.log(`MCP HTTP Proxy running on http://${HOST}:${PORT}`);
  console.log(`Health check: http://localhost:${PORT}/health`);
  if (API_KEY) {
    console.log(`Authentication: Enabled`);
  } else {
    console.log(`Authentication: Disabled (set MCP_API_KEY to enable)`);
  }
  console.log(`\nMCP Transport: SSE`);
  console.log(`  GET /sse - Establish SSE connection`);
  console.log(`  POST /message?sessionId=xxx - Send JSON-RPC messages`);
  console.log(`\nTo expose via Tailscale:`);
  console.log(`  tailscale serve --bg --http ${PORT}`);
  console.log(`\nTo expose via ngrok:`);
  console.log(`  ngrok http ${PORT}`);
  console.log(`\nTo expose via Cloudflare:`);
  console.log(`  cloudflared tunnel --url http://localhost:${PORT}`);
});

// Cleanup on exit
process.on('SIGINT', () => {
  console.log('\nShutting down...');
  for (const session of sessions.values()) {
    session.process.kill();
  }
  process.exit(0);
});