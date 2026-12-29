export interface AiProviderPreset {
  id: string;
  name: string;
  kind: 'local' | 'cloud';
  baseUrl: string;
  defaultModel: string;
  requiresKey: boolean;
  note: string;
}

export const AI_PROVIDER_PRESETS: AiProviderPreset[] = [
  {
    id: 'ollama',
    name: 'Ollama (本地离线)',
    kind: 'local',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5-coder:7b',
    requiresKey: false,
    note: '无需 API Key，数据不出本机',
  },
  {
    id: 'lmstudio',
    name: 'LM Studio (本地离线)',
    kind: 'local',
    baseUrl: 'http://127.0.0.1:1234/v1',
    defaultModel: 'local-model',
    requiresKey: false,
    note: '开启 Local Server 即可连接',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    kind: 'cloud',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    requiresKey: true,
    note: 'SQL 与运维指令性价比高',
  },
  {
    id: 'qwen',
    name: '通义千问 (DashScope)',
    kind: 'cloud',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    requiresKey: true,
    note: '阿里云百炼 OpenAI 兼容端点',
  },
  {
    id: 'zhipu',
    name: '智谱 GLM',
    kind: 'cloud',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
    requiresKey: true,
    note: '支持工具调用，响应速度快',
  },
  {
    id: 'siliconflow',
    name: '硅基流动 (SiliconFlow)',
    kind: 'cloud',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'Qwen/Qwen2.5-Coder-32B-Instruct',
    requiresKey: true,
    note: '聚合开源代码与推理模型',
  },
  {
    id: 'mimo',
    name: '小米 MiMo',
    kind: 'cloud',
    baseUrl: 'https://api.xiaomimimo.com/v1',
    defaultModel: 'mimo-v2.6-pro',
    requiresKey: true,
    note: 'OpenAI 兼容（模型名全小写）',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    kind: 'cloud',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    requiresKey: true,
    note: '官方 OpenAI 接口',
  },
  {
    id: 'custom',
    name: '自定义 OpenAI 兼容',
    kind: 'cloud',
    baseUrl: '',
    defaultModel: '',
    requiresKey: false,
    note: 'OneAPI / vLLM / 企业私有网关',
  },
];

export function findAiPreset(id: string): AiProviderPreset {
  return AI_PROVIDER_PRESETS.find((p) => p.id === id) ?? AI_PROVIDER_PRESETS[2];
}
