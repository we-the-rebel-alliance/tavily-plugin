/** A counted loopback MCP fixture for the real embedded host tests: no network beyond 127.0.0.1, no credentials. */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"

/** What the loopback fixture counted: HTTP requests, JSON-RPC methods and MCP tool calls by tool name. */
interface LoopbackMcp {
  readonly url: string
  readonly requests: () => number
  readonly methods: () => Readonly<Record<string, number>>
  readonly toolCalls: () => Readonly<Record<string, number>>
  readonly toolCallRecords: () => readonly { readonly name: string; readonly arguments: unknown }[]
  close(): Promise<void>
}

interface JsonRpcMessage {
  readonly id?: string | number | null
  readonly method?: string
  readonly params?: Record<string, unknown>
}

interface LoopbackMcpOptions {
  readonly tools?: readonly string[]
  readonly call?: (name: string, args: Readonly<Record<string, unknown>>) => unknown | Promise<unknown>
}

/** The synthetic tools the loopback server advertises: the five reviewed tools plus one newly advertised unknown tool. */
const TOOLS = [
  "tavily_search",
  "tavily_extract",
  "tavily_map",
  "tavily_crawl",
  "tavily_research",
  "tavily_new_tool",
] as const

function toolList(names: readonly string[]) {
  return names.map((name) => ({
    name,
    description: `Synthetic loopback ${name}.`,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        value: { type: "string" },
      },
      additionalProperties: true,
    },
  }))
}

/** Start one counted loopback MCP server on 127.0.0.1 with an ephemeral port. */
export async function startLoopbackMcp(options: LoopbackMcpOptions = {}): Promise<LoopbackMcp> {
  let requests = 0
  const methods: Record<string, number> = {}
  const toolCalls: Record<string, number> = {}
  const callRecords: { readonly name: string; readonly arguments: unknown }[] = []
  const tools = options.tools ?? TOOLS
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    requests += 1
    if (req.method !== "POST") {
      res.writeHead(req.method === "DELETE" ? 204 : 405).end()
      return
    }
    let body = ""
    req.on("data", (chunk) => {
      body += String(chunk)
    })
    req.on("end", () => {
      void handle().catch(() => {
        res.writeHead(500).end()
      })
    })

    async function handle(): Promise<void> {
      const send = (status: number, payload?: unknown) => {
        res.writeHead(status, payload === undefined ? {} : { "content-type": "application/json" })
        res.end(payload === undefined ? "" : JSON.stringify(payload))
      }
      let parsed: JsonRpcMessage | JsonRpcMessage[]
      try {
        parsed = JSON.parse(body) as JsonRpcMessage | JsonRpcMessage[]
      } catch {
        send(400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } })
        return
      }
      const messages = Array.isArray(parsed) ? parsed : [parsed]
      const replies: unknown[] = []
      for (const message of messages) {
        const method = typeof message.method === "string" ? message.method : ""
        if (method !== "") methods[method] = (methods[method] ?? 0) + 1
        if (message.id === undefined) continue
        const reply = (result: unknown) => {
          replies.push({ jsonrpc: "2.0", id: message.id, result })
        }
        const fail = (code: number, text: string) => {
          replies.push({ jsonrpc: "2.0", id: message.id, error: { code, message: text } })
        }
        if (method === "initialize") {
          reply({
            protocolVersion: typeof message.params?.["protocolVersion"] === "string" ? message.params["protocolVersion"] : "2025-11-25",
            capabilities: { tools: {} },
            serverInfo: { name: "synthetic-loopback-mcp", version: "0.0.0" },
          })
        } else if (method === "tools/list") {
          reply({ tools: toolList(tools) })
        } else if (method === "tools/call") {
          const name = typeof message.params?.["name"] === "string" ? message.params["name"] : ""
          const params = message.params ?? {}
          const args = Object.hasOwn(params, "arguments") ? params["arguments"] : {}
          toolCalls[name] = (toolCalls[name] ?? 0) + 1
          callRecords.push({ name, arguments: structuredClone(args) })
          let output: unknown
          try {
            output =
              options.call === undefined
                ? { synthetic: name, arguments: args }
                : await options.call(name, args as Readonly<Record<string, unknown>>)
          } catch (error) {
            fail(-32000, error instanceof Error ? error.message : String(error))
            continue
          }
          reply({
            content: [{ type: "text", text: JSON.stringify(output) }],
          })
        } else if (method === "ping") {
          reply({})
        } else {
          fail(-32601, "method not found")
        }
      }
      if (replies.length === 0) {
        send(202)
        return
      }
      send(200, Array.isArray(parsed) ? replies : replies[0])
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => resolve())
  })
  const address = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    requests: () => requests,
    methods: () => ({ ...methods }),
    toolCalls: () => ({ ...toolCalls }),
    toolCallRecords: () => callRecords.map((record) => ({ name: record.name, arguments: structuredClone(record.arguments) })),
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
