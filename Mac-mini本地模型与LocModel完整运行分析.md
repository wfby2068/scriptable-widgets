# Mac mini 本地模型与 LocModel 完整运行分析

整理日期：2026 年 11 月 28 日。本文汇总本次排查的配置、观测、源码结论、性能记录、已处理事项和遗留问题。进程号、端口分配与内存数据是排查时的快照，不代表阅读时的实时状态。全文不包含密码、API 密钥、Telegram 令牌或私人聊天原文。

## 一 核心结论

Mac mini 上曾经同时存在两套独立的本地推理服务：LocModel 界面管理的 8686 服务，以及为 Hermes 单独建立的 8687 模型路由服务。它们不会因为使用相同的模型文件而自动合并内存，也不会共同遵守一个“只加载一个模型”的限制。两套服务同时加载，是此前内存压力的重要来源。

停止聊天、重置会话、模型进入休眠、卸载模型以及退出服务，是五种不同的动作。没有聊天请求不代表进程退出；模型休眠也不保证进程全部内存被归还。

聊天慢的主要问题不只是思考模式。Hermes 的初始输入曾达到约 4.36 万 tokens；较长会话还会触发本地摘要压缩，并继续多轮工具调用。加载模型、处理长输入、压缩历史和工具循环都可能分别产生等待。

排查时已停止 LocModel 界面的 Defiant 实例；独立路由服务仍然运行。最后一次路由状态为 Bonsai 休眠、Defiant 未加载。后续优化建议尚未自动执行。

## 二 实际运行架构

```text
Mac mini 24 GiB 统一内存
│
├─ LocModel 3.6.5 图形应用
│  └─ 独立 llama-server，127.0.0.1:8686
│     └─ 此前直接加载 Defiant 9B，现已手动停止
│
└─ launchd 后台服务 com.hermes-agent.locmodel-chat
   └─ llama-server 路由器，127.0.0.1:8687
      ├─ Defiant 9B 子进程，按需启动
      └─ Bonsai 27B 子进程，按需启动
         └─ 子进程使用动态内部端口，调用方不应固定连接此端口

Hermes 主配置／sese 配置／其他接入此路由的客户端
                  ↓
       127.0.0.1:8687/v1
                  ↓
       路由器选择模型并等待可用推理槽位
```

8686 和 8687 使用同一来源的 llama-server 二进制，但拥有独立进程、参数、生命周期和内存。GUI 是否打开，不决定 8687 后台服务是否运行。

路由的 `models-max = 1` 只限制路由器自己管理的模型，并不约束 GUI 的 8686 服务。多个 Hermes agent 如果都调用 Bonsai，并不会各自获得一个独立推理槽位；当前模型配置 `parallel = 1`，请求可能排队。

## 三 软件与文件位置

| 项目 | 排查结果 |
| --- | --- |
| LocModel 应用 | `/Applications/LocModel.app` |
| 应用版本 | 3.6.5 |
| 应用标识 | `com.locmodel.app` |
| 模型目录 | `/Users/kevinlin/AI-Models` |
| LocModel 设置 | `/Users/kevinlin/Library/Application Support/LocModel/settings.json` |
| 推理引擎 | `/Users/kevinlin/Library/Application Support/LocModel/engines/b12755-metal/llama-b12755/llama-server` |
| 引擎版本 | `1.1.0-dev`，build 12755，commit `c94333133` |
| 构建环境 | Apple Clang 21，Darwin arm64 |
| 路由模型预设 | `/Users/kevinlin/.hermes-official/local-models/models.ini` |
| 路由日志 | `/Users/kevinlin/.hermes-official/local-models/server.log` |
| 引擎缓存目录 | `/Users/kevinlin/.hermes-official/local-models/cache` |
| 后台服务定义 | `/Users/kevinlin/Library/LaunchAgents/com.hermes-agent.locmodel-chat.plist` |
| 主 Hermes 配置 | `/Users/kevinlin/.hermes-official/config.yaml` |
| sese 配置 | `/Users/kevinlin/.hermes-official/profiles/sese/config.yaml` |
| Hermes 源码 | `/Users/kevinlin/.hermes-official/hermes-agent` |

这些是本机定位路径，不是公开下载地址。设置文件和 Hermes 配置中可能含有认证信息，不应直接上传原文件。

## 四 LocModel 设置与管理范围

本次读取的非敏感设置如下：

| 设置 | 值 | 对本次问题的意义 |
| --- | --- | --- |
| `models_dir` | `/Users/kevinlin/AI-Models` | 模型文件存放位置 |
| `port` | 8686 | GUI 所管理服务端口 |
| `lan_access` | false | GUI 服务未配置为局域网开放 |
| `autostart` | false | 已读到该值，但未独立验证其对应的全部启动行为 |
| `auto_restart` | true | GUI 设置中启用自动重启，不能据此推定所有故障的恢复细节 |
| `engine_cpu` | false | 未强制采用纯 CPU 引擎 |
| `perf_fa` | on | 启用 Flash Attention 设置 |
| `perf_kv` | q8_0 | KV 缓存精度设置 |
| `perf_spec` | auto | 推测解码设置为自动 |
| `no_fit`、`no_spec` | 空列表 | 无对应显式排除项 |
| `gpu_override` | null | 未显式覆盖 GPU 设置 |
| `custom_args` | 空对象 | 未配置额外自定义参数 |

此前 GUI 实例的实际命令包含 `--load-mode none`、`--fit on`、`--fit-target 2411`、`--fit-ctx 16384`、ngram-mod 推测解码、视觉投影以及 `np = 1`。界面显示的上下文数字与引擎最终参数可能不同，应结合实际启动命令和日志判断。

LocModel 还提供对话、Agent、知识库、图像、视频、监测等功能；这些功能不代表 Hermes 必须经过 LocModel 的界面对话层。本次 Hermes 走独立的 OpenAI 兼容接口。未对 LocModel 闭源应用的全部内部实现、窗口关闭语义及所有媒体流程做完整源码审计。

## 五 本地模型清单

| 模型 | 注册名称 | 权重文件约大小 | 视觉投影约大小 | 上下文 |
| --- | --- | --- | --- | --- |
| Qwen3.5 9B Defiant 系列 | `defiant-9b` | 6.360 GiB，Q4_K_M | 0.855 GiB，F16 | 65,536 tokens |
| Ternary Bonsai 2 27B | `bonsai-27b` | 7.102 GiB，Q2_0 | 0.867 GiB，BF16 | 65,536 tokens |

模型位置：

```text
/Users/kevinlin/AI-Models/
  DavidAU__Qwen3.5-9B-The-Defiant-Fable-Uncensored-Heretic-NEO-IMATRIX-MAX-MTP-GGUF/
    Qwen3.5-9B-The-Defiant-Fable-Uncnr-Heretic-NEO-MAX-Q4_K_M.gguf
    mmproj-F16.gguf

/Users/kevinlin/AI-Models/
  prism-ml__Ternary-Bonsai-2-27B-gguf/
    Ternary-Bonsai-2-27B-Q2_0.gguf
    Ternary-Bonsai-2-27B-mmproj-BF16.gguf
```

此前两个旧模型已经从当前注册列表移除，但文件仍保存在硬盘。硬盘上有文件不等于内存里有模型。Bonsai 名称中的 Ternary，以及 GGUF 的 Q2_0 格式，不能单独证明此构建采用专用三值计算内核。

## 六 独立路由服务配置

### 启动与自动恢复

服务使用 `RunAtLoad = true`、`KeepAlive = true`、`ThrottleInterval = 10`。这表示用户级 launchd 会按服务配置启动并维护进程。直接杀掉路由器进程可能触发重新启动，不是永久停用方法。

主要启动参数：

```text
llama-server
  --host 127.0.0.1
  --port 8687
  --models-preset /Users/kevinlin/.hermes-official/local-models/models.ini
  --models-max 1
  --no-ui
```

环境变量 `LLAMA_CACHE` 指向前述缓存目录。服务日志记录在 `server.log`。

### 模型预设

```ini
version = 1

[*]
ctx-size = 131072
parallel = 1
batch-size = 512
ubatch-size = 256
cache-ram = 2048
cache-type-k = q8_0
cache-type-v = q8_0
flash-attn = on
sleep-idle-seconds = 1800

[defiant-9b]
model = /Users/kevinlin/AI-Models/DavidAU__Qwen3.5-9B-The-Defiant-Fable-Uncensored-Heretic-NEO-IMATRIX-MAX-MTP-GGUF/Qwen3.5-9B-The-Defiant-Fable-Uncnr-Heretic-NEO-MAX-Q4_K_M.gguf
mmproj = /Users/kevinlin/AI-Models/DavidAU__Qwen3.5-9B-The-Defiant-Fable-Uncensored-Heretic-NEO-IMATRIX-MAX-MTP-GGUF/mmproj-F16.gguf
ctx-size = 65536
jinja = true
reasoning = off
chat-template-kwargs = {"enable_thinking":false}

[bonsai-27b]
model = /Users/kevinlin/AI-Models/prism-ml__Ternary-Bonsai-2-27B-gguf/Ternary-Bonsai-2-27B-Q2_0.gguf
mmproj = /Users/kevinlin/AI-Models/prism-ml__Ternary-Bonsai-2-27B-gguf/Ternary-Bonsai-2-27B-mmproj-BF16.gguf
ctx-size = 65536
jinja = true
reasoning = off
chat-template-kwargs = {"enable_thinking":false}
```

两个模型各自的 65,536 会覆盖公共的 131,072；不能按公共值认为实际拥有 128K 上下文。

`cache-ram = 2048` 是提示缓存相关预算，单位 MiB，不是整个进程的 2 GiB 内存上限。它不涵盖模型权重、全部计算工作区、所有上下文状态或应用的其他分配。

`parallel = 1` 表示一个并发推理槽位。`batch-size`、`ubatch-size` 影响输入处理的批次与计算开销。KV 使用 q8_0；不能用权重文件大小估算完整运行内存。

此服务未显式设置内存安全余量，沿用该版本默认值 0；未显式固定 mmap 策略，沿用引擎策略。检查点相关参数也未显式设置，所审版本默认最大检查点数 32、最小间隔 8,192 tokens。默认值与实际保留量不是同一概念。

## 七 一条消息的完整执行路径

1. Telegram 或其他客户端把消息交给 Hermes。
2. Hermes 根据实际运行的 profile 选择模型、接口和会话配置。
3. Hermes 拼接身份与系统提示、规则、工具定义、相关历史等输入。用户只发“在吗”，实际请求也可能有数万 tokens。
4. 若上下文达到压缩触发条件，Hermes 先请求模型摘要；该请求自身也需要处理大量输入。
5. 请求到达 8687 路由器。目标模型未加载时需要启动子进程；模型休眠时需要恢复；槽位忙碌时可能等待。
6. 引擎加载模型与所需上下文、视觉投影等资源，再处理提示词，即 prefill。
7. 模型逐 token 生成内容。如果输出工具调用，Hermes 执行工具并把结果带入下一次模型请求。
8. 工具和模型可能多轮往返，直到得到最终回答、触发限制、报错或用户停止。
9. 请求结束后服务继续待命；达到 1,800 秒空闲条件时才进入已配置的休眠流程。

因此总等待时间可以理解为：排队、冷加载或唤醒、输入处理、生成、历史压缩与工具往返的累计。关闭思考模式主要减少相关生成开销，不会自动缩短巨大输入，也不会阻止工具循环。

## 八 停止 重置 休眠 卸载和退出

| 动作 | 停止当前生成 | 清理聊天历史 | 保证模型子进程退出 | 保证释放全部进程内存 |
| --- | --- | --- | --- | --- |
| Hermes `/stop` | 取消当前运行 | 否 | 否 | 否 |
| Hermes `/new` | 开始新会话，运行状态以实际处理为准 | 新会话不沿用旧对话；系统规则仍存在 | 否 | 否 |
| 模型空闲休眠 | 等待空闲后进入 | 否 | 否 | 否 |
| 路由器卸载模型 | 走模型卸载流程 | 不删除 Hermes 历史 | 目标子进程按卸载流程退出 | 退出后进程资源由系统回收 |
| LocModel 中停止模型 | 停止 GUI 管理的模型 | 不等于删除历史 | 影响 GUI 对应实例 | 不影响独立 8687 实例 |
| 退出 LocModel 应用 | 依应用具体行为 | 不等于删除历史 | 未对所有退出场景验证 | 不影响独立 launchd 服务 |
| 只杀路由器 PID | 中断连接 | 不删除历史 | 不宜作为完整停用方式 | KeepAlive 可能马上重新启动 |
| 正确停用后台服务并确认子进程退出 | 服务停止 | 不删除历史 | 需要核实进程树 | 相应进程退出后资源回收 |

`/new` 后变成云模型的历史原因，是当时本地模型选择只对当前会话有效；新会话重新采用 profile 默认模型。后来 sese 已把 Bonsai 写成默认。主 profile 与 sese 的默认值互不等同。

### 休眠的源码结论

本次对照的是与实际二进制 commit 对应的 llama.cpp 源码，避免以新版本行为代替本机实现。

`server-context.cpp` 的 `destroy()` 释放或重置模型初始化状态、推测解码相关对象与多模态上下文；休眠入口会调用该销毁流程，唤醒时再调用模型加载流程。但该销毁函数没有同时清空所有 `prompt_cache` 和 `slots` 成员，不能把“休眠”等同于“进程已经完全清空”。

加载时会重建槽位，启用时也会新建提示缓存。因此不能保证进入休眠后再次唤醒仍有完整热缓存命中。

`server-models.cpp` 的模型卸载流程会通知子进程停止，并对特定加载、超时等路径使用强制终止。卸载与休眠是不同状态。

## 九 为什么内存没有聊天也很高

### 内存的组成

运行占用包括权重、视觉投影、KV 或其他模型状态、提示缓存和检查点、批处理工作区、Metal 分配及运行时开销。还要叠加其他应用、系统、压缩内存和文件缓存。

这台机器是 24 GiB 统一内存。CPU 与 GPU 共享物理内存；GPU 可用内存不是额外赠送的一份 RAM。GGUF 文件 7 GiB 不代表模型只需要 7 GiB，也不代表进程每一项分配会始终驻留在物理内存。

macOS 可以压缩不活跃页面或换出到 SSD。swap 使用量是全系统数据，不能全部算到某个模型头上；即使压力下降，系统也未必立刻把历史换出页面全部读回或清空交换文件。

### 本次实际观测

| 阶段 | 观测 |
| --- | --- |
| GUI Defiant 与路由 Bonsai 同时存在 | Defiant footprint 约 15 GiB，Bonsai 约 9.57 GiB，系统 swap 约 20.4 GiB |
| 停止 GUI Defiant 后 | 对应进程和 8686 监听消失；后续 swap 从约 12.5 GiB、10.6 GiB 逐步降至约 8.46 GiB |
| 最后一次审计附近 | 路由 Bonsai 休眠，Defiant 未加载；内存压力级别 1，对应正常状态 |
| 休眠 Bonsai 子进程 | footprint 约 4.8 GiB，峰值约 9.5 GiB；可写区域约 5.2 GiB，其中约 4.8 GiB 已换出 |
| 同一阶段的物理驻留 | 可写区域驻留很小，其他映射还包含共享库；不能用单一 RSS 解释 footprint |
| 系统其他项 | 压缩内存约 4.4 GiB，wired 约 3.6 GiB，文件缓存约 5.8 GiB，均为当时快照 |

最后一次监控采样内存约 16.9 GiB，附近一次约 17.3 GiB；系统 swap 约 8,660.50 MiB。数值有采样时差，不应拼成完全同时发生的一张内存账单。

休眠进程的剩余分配可能包含提示缓存、检查点和其他状态，但现有证据不能把全部 4.8 GiB 精确分摊，更不能直接下结论为内存泄漏。

`vmmap` 的约 392.5 GiB 虚拟地址范围不是实际占用 392.5 GiB RAM。`ps` 的 RSS、`vmmap` 的 footprint、压缩内存、swap 与监控小组件的“已用内存”采用不同口径。

### 小组件内存数字的口径

监控后端按系统 VM 统计近似计算：匿名驻留、wired、物理压缩器占用，并扣除 purgeable 项。它不把文件缓存和磁盘上的 swap 使用量直接全部加进“已用内存”。

实现位置在本机监控后端 `collector.m` 约第 135 至 150 行：

```text
/Users/kevinlin/.hermes-official/artifacts/mac-mini-monitor/backend/collector.m
```

所以小组件与活动监视器、top 的某个字段未必逐项一致。判断是否真的吃紧，应一起看内存压力、交互是否卡顿和持续换页情况。

### 全部换出或卸载后会不会更慢

会影响下一次冷启动或首次访问，但不能一概认为每次聊天都会变成十分钟。换出页面要读回，卸载模型则需要重新加载。具体耗时还取决于存储、输入长度、缓存命中、模型和是否有其他请求。

长期热驻留偏向响应速度，完整卸载偏向空闲时归还资源；30 分钟休眠是两者之间的策略，但不是“完整退出”。空闲后第一次慢，与持续聊天每次都慢，应该分别诊断。

## 十 Hermes 配置差异与超长等待

### 主 profile

主配置默认使用 CPA 的 `gpt-6.1-sol`，接口是本机 8317。配置了持久化模型切换。主配置中本地模型有关闭思考的覆盖项；辅助压缩明确选择 CPA 的 `gpt-5.6-luna`。

### sese profile

sese 默认是 `bonsai-27b`，提供方 `custom:locmodel-local`，接口为本机 8687，65,536 tokens。它使用独立配置，不能假设自动继承主 profile 的所有辅助模型或推理覆盖设置。

本次排查中，sese 的辅助压缩仍是自动选择；实际日志显示压缩用到 Bonsai。sese 的 reasoning 覆盖是空对象，但服务端模型预设本身关闭思考。

压缩相关设置包括：`threshold = 0.4`、`threshold_tokens = 400000`、`protect_last_n = 20`。写入 400,000 不会使 65K 模型真正获得 400K 上下文；实际日志仍按有效窗口约束，出现约 55,705 tokens 的阈值。

### 一次接近十分钟的日志链条

- 会话约 199 条消息，估计 55,831 tokens，超过约 55,705 的阈值。
- 本地 Bonsai 摘要压缩耗时约 233.498 秒。
- 随后一次模型 API 阶段约 186.1 秒。
- 后续仍存在多轮 `execute_code` 或终端工具调用。
- 日志从约 19:12:27 持续到用户约 19:21:37 停止，总计约 9 分 10 秒。

另有运行记录达到约 90 轮工具交互，并出现极大的循环预算值。普通文字聊天如果也进入这种流程，主观体验会像“没有回答”。这不是单看模型 token/s 可以解释的问题。

sese 的 persona 与工具相关规则可能使普通聊天触发额外流程。应结合实际工具调用轨迹治理；本文件不公开私人提示词或聊天原文。

## 十一 性能测试记录及边界

| 场景 | 结果 | 能说明什么 |
| --- | --- | --- |
| 早期上下文设为 16K | Hermes 启动请求约 43,639 tokens，超出窗口 | `/new` 不能保证输入很短，16K 配置不适合当时提示词 |
| 改成 65K 后 Defiant 长输入 | 合成约 44,023 tokens，约 82.9 秒，返回 2 tokens 的 OK | 此规模请求可完成，不等于真实会话端到端延迟 |
| 改成 65K 后 Bonsai 长输入 | 相近合成请求约 273.8 秒，返回 2 tokens 的 OK | Bonsai 在长输入场景可能明显更慢 |
| 真实问候输入处理 | 约 43.6K tokens，prefill 约 74.77 或 75.54 秒；随后生成约 6.1 或 11.5 秒 | 简短问候的长等待主要可能发生在输入阶段 |
| Bonsai 一次正常生成 | 约 10.6 tokens/秒 | 仅为该次生成速率，不含所有前置工作 |
| 缓存测试首次请求 | 约 12,025 tokens，18.63 秒 | 首次处理仍有成本 |
| 后续可复用请求 | 约 0.29 秒，缓存命中约 12,009 tokens | 合适前缀复用能大幅减少输入处理 |

缓存测试期间存在其他请求，包括实际约 43K 的输入；结果仅说明该次复用成功，不能承诺所有多轮聊天都能达到 0.29 秒。

合成测试、一次工具成功和真实复杂 agent 长期稳定性是不同验证范围。既往简短工具测试成功，不能据此保证所有 agent 工作流都流畅。

## 十二 已经完成的调整

1. 用两个新模型替换旧模型注册项，旧权重文件保留。
2. 两个本地模型上下文从早期 16K 调整至 65,536，并完成长输入可用性测试。
3. 服务端本地模型关闭思考，设置 `reasoning = off` 和模板 `enable_thinking = false`。
4. 提示缓存从早期 0 调整到 2,048 MiB；空闲休眠从早期 120 秒改为 1,800 秒。
5. 通过 LocModel 运行界面停止 Defiant，确认 8686 与对应进程退出。
6. sese 将 Bonsai 设为默认模型，处理新会话回到原云模型的配置问题。
7. 保留独立 8687 路由器，实现按需加载和单模型管理。
8. 对照与实际引擎相同 commit 的源码核对休眠、唤醒和卸载，修正“休眠等于完全释放”的理解。

这些调整没有完成普通聊天与工具任务分流，也没有给 sese 自动增加明确的工具轮数或时间上限。

## 十三 当前问题清单

| 问题 | 已有证据 | 状态 |
| --- | --- | --- |
| 两套服务曾重复占用内存 | 8686 Defiant 与 8687 Bonsai 同时存在 | GUI Defiant 已停止；以后再次启动仍可能重现 |
| 系统 swap 较大 | 曾约 20.4 GiB，后降至约 8.46 GiB | 已改善，仍需结合实时内存压力判断 |
| 休眠并未完全归还进程占用 | Bonsai sleeping 时 footprint 约 4.8 GiB | 引擎生命周期和保留状态需继续评估 |
| 新会话起始提示太大 | 约 43.6K tokens | 尚未精简 |
| sese 在本地做历史压缩 | 一次约 233.5 秒 | 尚未明确改配 |
| 普通聊天可能陷入工具循环 | 多轮终端调用、曾约 90 轮 | 尚未设置针对性边界或分流 |
| 多调用方共享单槽位 | `parallel = 1` | 存在排队可能，不能凭配置认定每次慢都由排队导致 |
| 主配置与 profile 行为不一致 | 压缩模型、reasoning 覆盖等不同 | 已定位，尚未全部统一 |
| 文本场景仍配置视觉投影 | 两个模型均带 mmproj | 是否可省略需按实际图像需求验证 |
| 缺少明确的热驻留与退出策略 | 目前 30 分钟休眠，不是完整卸载 | 尚未选定最终策略 |
| 内存统计口径容易误读 | RSS、footprint、swap、小组件公式不同 | 已解释，不能仅凭百分比认定泄漏 |

## 十四 建议的优化顺序

### 优先处理普通聊天耗时

先让简单文字聊天直接回答，减少不必要工具调用，并为任务设置合理的最大轮数、超时和取消边界。明确工作流应由哪个 profile 执行，避免通过重启模型掩盖逻辑问题。

精简约 43K 的默认输入：检查重复规则、过量身份背景、常驻工具定义和无关上下文。目标是减少每一轮需要重新处理的内容，并保留实际需要的能力。

### 明确历史压缩策略

sese 的辅助压缩应明确选择本地还是云端。云端压缩可能更快，但会把相关本地聊天内容发送给对应服务，应在确定隐私偏好后配置。不能因为主 profile 使用 CPA，就默认为 sese 已经相同。

压缩阈值、保护消息数与实际上下文窗口需要一起调整，避免频繁压缩，也避免临近窗口极限才开始处理庞大历史。

### 选择内存与首轮速度的取舍

| 策略 | 优点 | 成本 |
| --- | --- | --- |
| 保持热模型 | 连续使用首轮较快 | 长期占用内存，可能影响其他应用 |
| 保留当前空闲休眠 | 部分资源可释放 | 唤醒需加载，仍可能保留较大分配 |
| 空闲后完整卸载 | 退出子进程后更明确地归还其资源 | 下次需要冷加载 |
| 统一入口并避免 GUI 重复实例 | 降低重复加载机会 | 需要明确日常使用习惯及 GUI 需求 |

不建议把反复 kill 进程作为正常策略。真正停止后台服务，需要处理 launchd 的维护行为并检查模型子进程；仅关闭 LocModel 窗口或执行 `/stop` 都不能替代。

### 最后微调推理参数

若 sese 确定只需要文字，可单独验证去掉视觉投影的收益与兼容性。再按实测调整上下文、缓存、检查点、批次或并行槽位。增加并行可能增加内存，不能把它当成无代价的加速。

## 十五 下一轮验证应记录什么

- 空闲、热模型、休眠、完整卸载四种状态的进程树、监听端口、内存压力、footprint、RSS、压缩内存和 swap。
- 从请求开始到首个 token、最终回答的时间；将排队、加载、prefill、生成、压缩和工具时间分别记录。
- 相同短输入、相同长前缀复用、重置会话、超过空闲期限后再调用的差异。
- 普通聊天是否触发工具，工具循环是否在设定的边界内停止。
- 主 profile 与 sese 的实际模型、接口、上下文、辅助压缩模型是否和预期一致。

避免为了测试主动重复制造巨大上下文或压满内存；优先使用已有日志和受控的小样本。

## 十六 资料与源码依据

以下链接用于追溯本次分析，并非保证未来版本行为相同。

- [LocModel 官方网站](https://locmodel.com/)
- [LocModel 更新记录](https://locmodel.com/changelog.html)
- [与本机 commit 对应的 llama.cpp 服务端说明](https://github.com/ggml-org/llama.cpp/blob/c94333133/tools/server/README.md)
- [模型上下文 销毁 休眠与加载实现](https://github.com/ggml-org/llama.cpp/blob/c94333133/tools/server/server-context.cpp#L1156)
- [模型路由与子进程管理实现](https://github.com/ggml-org/llama.cpp/blob/c94333133/tools/server/server-models.cpp)
- [Apple 活动监视器内存说明](https://support.apple.com/en-mide/guide/activity-monitor/actmntr1004/mac)

本次下载留存的对应源码：

```text
/Users/kevinlin/Documents/Codex/2026-11-28/macmini/local-model-audit/
  README.md
  server-context.cpp
  server-models.cpp
```

本文覆盖本次本地模型、LocModel、Hermes 调用链及相关内存排查的全部主要信息。其他服务器的登录凭证、机器人令牌、家庭代理节点认证及无关私人内容不属于本次报告范围。
