export interface ChatModel {
  id: string;
  name: string;
  provider: string;
  context: number;
  cost: number;
  toolUse: boolean;
  description: string;
}

export const MODELS: ChatModel[] = [
  {
    id: "deepseek/deepseek-v4.1-flash-1214-free",
    name: "DeepSeek V4.1 Flash (Free)",
    provider: "DeepSeek",
    context: 1048576,
    cost: 0,
    toolUse: true,
    description: "Free model with tool calling and long context",
  },
  {
    id: "z-ai/glm-5.3-flash-free",
    name: "GLM 5.3 Flash (Free)",
    provider: "Z.ai",
    context: 1000000,
    cost: 0,
    toolUse: true,
    description: "Free model for fast responses and tool use",
  },
];

export const DEFAULT_MODEL = "deepseek/deepseek-v4.1-flash-1214-free";

export const MODEL_STORAGE_KEY = "selected-model";
