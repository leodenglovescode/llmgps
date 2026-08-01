# llmgps

[![Docker](https://img.shields.io/badge/docker-ghcr.io-2496ED?style=for-the-badge&logo=docker&logoColor=white)](https://github.com/leodenglovescode/llmgps/pkgs/container/llmgps)
[![CI](https://img.shields.io/github/actions/workflow/status/leodenglovescode/llmgps/docker-publish.yml?style=for-the-badge&label=CI&logo=githubactions&logoColor=white)](https://github.com/leodenglovescode/llmgps/actions)
[![Next.js](https://img.shields.io/badge/Next.js-16-black?style=for-the-badge&logo=next.js&logoColor=white)](https://nextjs.org)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![GitHub Stars](https://img.shields.io/github/stars/leodenglovescode/llmgps?style=for-the-badge&logo=github&logoColor=white&color=gold)](https://github.com/leodenglovescode/llmgps/stargazers)
[![Last Commit](https://img.shields.io/github/last-commit/leodenglovescode/llmgps?style=for-the-badge&logo=github&logoColor=white)](https://github.com/leodenglovescode/llmgps/commits/main)
[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e?style=for-the-badge)](LICENSE)

[English](README.md)

**llmgps 是一个可私有化部署的多模型推理工作站。** 它把同一个问题和同一份检索证据交给多个 LLM，
收集它们各自独立的回答，在存在分歧时让它们互相辩论，最后合成为一个答案。

它源于一个很实际的困扰：Claude、ChatGPT、DeepSeek 各有所长，但分散在不同标签页里使用，意味着重复的上下文、
不一致的资料检索，以及需要你自己去人工调和三份不同的答案。llmgps 把这份调和工作放在一处完成——在你自己的
机器上，用你自己的 API Key。

## 它和「同时和多个模型聊天」有什么不同

- **共享证据**：联网检索只集中执行一次（Brave 或 Tavily），同一份证据分发给所有回答模型——所以模型之间的
  分歧来自推理本身，而不是各自拿到了不同的搜索结果。
- **先独立表态**：第一轮中回答模型看不到彼此的答案，交叉影响被刻意推迟到辩论阶段。
- **辩论是有条件触发的**：由合成器模型判断各方是否已经基本一致，只有在不一致时才进入辩论轮。
- **失败降级而非中断**：某个模型报错会被记录为失败并继续用其余模型；搜索失败、压缩失败、记忆相关性判断失败
  都不会终止整个流程。
- **昂贵的工作不会白费**：如果只是最后的合成失败，你仍会拿到各模型的原始观点，可以单独重试合成——无需重跑
  扇出与辩论。
- **配置本地优先**：API Key、设置与聊天记录都保存在本地 SQLite 中，加密为一条 AES-256-GCM 记录。没有任何
  数据发往 llmgps 的服务器，因为根本不存在这样的服务器。

llmgps 并不宣称发明了多智能体辩论、LLM 议会或 mixture-of-agents，它只是这些思路的一个可自托管、
可自行修改的工程实现。

---

## 寻找共建者

这是一个体量不大但覆盖面很广的项目，正在寻找合作者。目前最需要帮助的方向：

| 方向 | 在本仓库中的具体位置 |
| --- | --- |
| LLM 编排 | `src/lib/gps.ts` 中的辩论循环、共识判定与轮次控制 |
| 服务商接入 | `src/lib/llm.ts` 与 `src/lib/gps.ts` 中的新增 provider 与请求形态 |
| 推理成本优化 | 提示词缓存、避免重复调用、更廉价的裁判/共识路径 |
| 检索与证据增强 | 查询生成、结果排序、逐轮证据刷新 |
| 评测与基准 | 目前完全没有对比 Single / GPS / Debate 的评测工具 |
| 辩论与共识算法 | 当前共识仅为一次 YES/NO 判断，按论点粒度拆解会更好 |
| 前端体验 | `src/components/llmgps-shell.tsx` 是一个亟需拆分的巨型客户端组件 |
| 本地模型支持 | Ollama 路径、模型发现、超时与代理绕过行为 |
| 稳定性与测试 | 目前尚未配置任何测试框架，这是一个高价值的空缺 |

请先阅读 **[CONTRIBUTING.md](CONTRIBUTING.md)**（环境搭建、架构导览与评审要求）与
**[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**（更深入的技术说明）。如果你使用 AI 编码助手，
请让它先读 [AGENTS.md](AGENTS.md)。

欢迎小而聚焦的 PR，也欢迎只是描述你遇到的问题的 Issue。

---

## 目录

- [三种模式](#三种模式)
- [功能特性](#功能特性)
- [应用截图](#应用截图)
- [部署与设置](#部署与设置)
- [辩论模式流程图](#辩论模式逻辑流程图)
- [项目致谢与贡献](#项目致谢与贡献)

---

## 三种模式

| 模式 | 使用的模型 | 流程 |
| --- | --- | --- |
| **Single（单模型）** | 1 个回答模型 | 单个模型直接作答，没有合成步骤，即普通对话。 |
| **GPS** | 最多 5 个回答模型 + 1 个合成模型 | 所有回答模型并行、独立地回答同一提示词，合成模型将它们的答案整合为一个回复，并指出分歧所在。 |
| **Debate（辩论）** | 最多 5 个回答模型 + 1 个合成模型 | 在 GPS 之上增加共识判定：若各方并未基本一致，则彼此阅读对方答案并逐点辩论，最多 2 轮后进入合成。 |

辩论模式是最昂贵的：5 个回答模型 + 2 轮，加上共识判定与合成，单次运行可能产生约 19 次模型调用。
日常使用建议以 GPS 模式为主。

### 辩论流程细节

1. **扇出**：所有回答模型收到同一份提示词（若开启搜索，还包含同一份证据），并行独立作答。
2. **共识判定**：合成模型读取全部观点，只回答 `YES` 或 `NO`——它们在核心结论上是否基本一致。
   若这次判定本身失败，系统保守地按「未达成共识」处理。
3. **辩论轮**：判定为 `NO` 时，每个模型都会看到其他模型的答案，并被要求逐点回应分歧。
4. **证据刷新**：仅在进入第 2 轮之前，且仅当联网搜索已启用并配置了 Key 时，才会重新执行检索，
   让第二轮基于更新的证据展开。刷新失败不影响流程，会沿用上一轮证据。
5. **合成**：达成共识或用尽 2 轮后，由合成模型产出最终答案。若开启了压缩，会先把辩论内容压缩为结构化摘要
   以控制合成提示词的长度。

关于措辞：llmgps 产出的是**基于网络证据、由多模型合成**的答案。检索到的搜索片段是提供给模型的证据，
并不构成核验——系统不会对最终答案做事实核查。

### 共享检索架构

开启联网搜索时，检索在每一轮中只执行一次，并由所有回答模型共享：

```
用户问题
  → 查询生成模型产出最多 5 条聚焦查询   （可选；未配置时回退为原始问题）
  → 逐条查询 Brave 或 Tavily
  → 按 URL 去重，整理为一份带日期的证据块
  → 该证据块以 user/assistant 消息对的形式前置到对话中
  → 每个回答模型都收到完全相同的证据
  → 共识判定 → 辩论轮（可含证据刷新）
  → 合成
```

---

## 功能特性
- **三种推理模式**：Single、GPS、Debate，可逐条消息切换。
- **14 个服务商接入**：OpenAI、Anthropic、Gemini、OpenRouter、DeepSeek、Kimi、Qwen、Mistral、
  智谱、xAI、任意 OpenAI 兼容自定义端点、Ollama，以及**通过已有订阅使用的 Claude Code 与 Codex**
  ——统一归入五种请求形态。
- **订阅模式，无需 API Key**：直接复用你已经付费的 Claude Pro/Max 或 ChatGPT Plus，
  详见[订阅模式服务商](#订阅模式服务商无需-api-key)。
- **模型由你决定**：模型 ID 在设置中按服务商自行填写，而非从写死的列表中选取，因此新模型发布后无需等待
  llmgps 更新即可使用。
- **实时流式输出**：所有回答模型的正文与推理过程同时逐 token 流式返回（OpenAI 兼容、Anthropic、Ollama
  为增量流式；Gemini 为一次性返回）。
- **Ollama 集成**：本地模型可直接作为回答模型或合成模型，支持模型发现与代理绕过。
- **联网搜索**：支持 Brave 与 Tavily，可指定专门的查询生成模型。
- **上下文压缩与滚动上下文**：把冗长的辩论压缩为结构化摘要，并可将该摘要作为下一轮的上下文继续使用。
- **用户记忆**：最多 20 条短备注，仅在相关性判定认为对当前问题有用时才注入。
- **扩展思考**：可选开启 Anthropic extended thinking 并配置 token 预算。
- **本地加密存储**：设置、API Key 与聊天记录以 AES-256-GCM 加密后存入 SQLite。
- **代理支持**：provider 与搜索流量支持 HTTP / SOCKS5 代理，并可对 Ollama 单独绕过。
- **双语界面**：英文与简体中文。

---

## 应用截图
<img width="960" height="479" alt="Desktop UI" src="https://github.com/user-attachments/assets/3edb46ce-21d3-41fa-b006-d010ba648ab9" />
<img width="381" height="447" alt="Mobile UI" src="https://github.com/user-attachments/assets/cfb64f1f-d073-4d1f-86f1-12b9b9847d45" />

---

## 部署与设置

### Docker 部署（推荐）

**拉取并运行：**
```bash
docker pull ghcr.io/leodenglovescode/llmgps:main

docker run -d \
  -p 3000:3000 \
  -e LLMGPS_DATA_KEY=your-secret-key \
  -v llmgps-data:/data \
  --name llmgps \
  ghcr.io/leodenglovescode/llmgps:main
```

**访问**：`http://localhost:3000`

> 将 `LLMGPS_DATA_KEY` 设置为任意强密钥字符串。`/data` 卷用于持久化保存对话历史和配置。

### 本地开发

需要 **Node.js 22**（应用使用了内置的 `node:sqlite` 模块；CI 与 Docker 镜像同样运行 Node 22）。

1. **安装**：`npm install`
2. **启动**：`npm run dev`
3. **访问**：`http://localhost:3000`

首次运行需在浏览器中创建唯一的 owner 账号（用户名 + 密码），随后在设置中填写各服务商的 API Key
与模型 ID。

其他脚本：`npm run build`、`npm run start`、`npm run lint`；类型检查使用 `npx tsc --noEmit`。
项目**尚未配置测试脚本**，详见 [CONTRIBUTING.md](CONTRIBUTING.md)。

### 环境变量

完整示例见 [`.env.example`](.env.example)，本地开发时全部可选：

| 变量 | 用途 |
| --- | --- |
| `LLMGPS_DATA_FILE` | SQLite 数据库路径。本地默认为项目根目录下的 `.llmgps-data.sqlite`，容器内为 `/data/llmgps-data.sqlite`。 |
| `LLMGPS_DATA_KEY` | 直接提供加密密钥。 |
| `LLMGPS_DATA_KEY_FILE` | 从文件读取加密密钥（适用于 Docker secrets 等挂载场景）。 |
| `LLMGPS_LOG_DIR` | 服务端日志目录，默认 `./logs`，保留 1 天。 |
| `NEXT_PUBLIC_APP_NAME` | 界面上显示的应用名称。 |
| `NEXT_DEV_ALLOWED_ORIGINS` | Next.js 开发环境允许的来源（逗号分隔），默认包含 localhost 及检测到的内网 IPv4。 |

### 数据存储与安全
llmgps 将所有敏感配置以加密形式存放在 SQLite 中。
- **加密方式**：AES-256-GCM，密钥由 `LLMGPS_DATA_KEY` 经 scrypt 派生。
- **密钥管理**：本地开发会自动生成权限为 `0600` 的 `.llmgps-data.key`；Docker 部署必须自行提供密钥。
- **数据持久化**：请挂载 `/data` 目录以保存对话历史和配置。
- **单一 owner**：每个部署仅一个账号，会话 Cookie 由 HMAC 签名，签名密钥本身也存放在加密载荷中。

这套机制防的是「有人在没有密钥的情况下直接读取数据库文件」，并不能替代「不要把本服务暴露在公网上」。

### 订阅模式服务商（无需 API Key）

如果你已经订阅了 **Claude Pro/Max** 或 **ChatGPT Plus**，llmgps 可以直接把它们当作模型使用——
无需 API Key，也不按 token 计费。原理是调用你本机上已经登录好的 `claude` 与 `codex` 命令行工具。

这两个 CLI 都是可以执行 shell 命令的编码 agent，而 llmgps 会把不可信的文本（联网搜索结果）放进
每一个提示词里。因此它们**不会**运行在 llmgps 内部，而是运行在一个独立容器中：不含数据库、不含
API Key、不含加密密钥。但两者的工具限制强度**并不相同**：Claude Code 经过验证确实禁用了全部工具、
无法执行命令；Codex 没有等效的「一键禁用全部工具」开关，应当假定它仍可能执行操作，唯一的防线是
这个容器里除了它自己的订阅凭据之外没有任何值得触碰的东西。完整威胁模型、两者差异与自行验证方法见
[`agent-service/README.md`](agent-service/README.md)。

```bash
# 1. 先在宿主机登录一次
claude          # 完成登录后退出
codex           # 同上

# 2. 启动两个容器
export LLMGPS_DATA_KEY=your-strong-secret
export LLMGPS_AGENT_SECRET=$(openssl rand -hex 32)
docker compose up -d
```

随后在「设置 → 服务商」中启用 **Claude Code** 或 **Codex**，将服务地址填为
`http://llmgps-agents:8080`，粘贴同一个 `LLMGPS_AGENT_SECRET`，点击**测试连接**。
之后像其他服务商一样填入模型 ID（`sonnet`、`opus`、`haiku`、`gpt-5.6-terra` 等）即可。

**启用前请注意：**

- **Claude Code 与 Codex 的锁定强度不同。** Claude Code 的工具锁定经过验证确实能阻止命令执行；
  Codex 做不到同等强度——它没有「一键移除全部工具」的开关，应当把它当作*在自己的容器内*仍可能执行
  命令来对待，安全性依赖于容器里没有值得触碰的东西。测试过程与结论见
  [`agent-service/README.md`](agent-service/README.md)。
- agent 容器中会以明文形式持有你的订阅凭据——这正是它存在的目的。该容器被攻破会损失订阅访问权限，
  但不会波及你的 API Key、聊天记录或数据库。
- 延迟明显高于普通 API 调用：每次请求都需要启动一个 CLI 进程。因此并不适合承担共识判定、
  查询生成这类廉价的辅助角色。
- 请自行确认所用订阅的条款。它们本质上是交互式编码工具，从另一个应用中驱动它们未必符合订阅的预期用途。

### Ollama 接入
1. 启动 Ollama。
2. 在 llmgps 设置页面开启 Ollama 并填写 Base URL（如 `http://127.0.0.1:11434`）。
3. 添加需要的本地模型 ID，即可将其选为回答模型或合成模型。

若 provider 流量走了代理，请同时开启 **Ollama 绕过代理**，让本地请求直连。

---

## 辩论模式逻辑流程图

<img width="507" height="2048" alt="debate-logic-flow" src="https://github.com/user-attachments/assets/810ffe7c-21ce-483a-904a-acc30aaebd84" />

---

## 文档

- [CONTRIBUTING.md](CONTRIBUTING.md) —— 环境搭建、架构导览、检查清单与 PR 要求
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) —— 系统实际运作方式，逐文件说明
- [AGENTS.md](AGENTS.md) —— 面向 AI 编码助手的简要入口

---

## 项目致谢与贡献
- **构思与逻辑**：[@leodenglovescode](https://github.com/leodenglovescode)
- **代码辅助**：GitHub Copilot

欢迎参与贡献！请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md)，也欢迎直接提交 Issue 反馈问题。

本项目基于 [MIT 许可证](LICENSE) 开源。
