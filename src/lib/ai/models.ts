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
    id: "deepseek-v4.1-flash-1214",
    name: "DeepSeek V4.1 Flash",
    provider: "DeepSeek",
    context: 1048576,
    cost: 2,
    toolUse: true,
    description: "Fast model with tool calling and long context",
  },
  {
    id: "deepseek-v4.1-flash-1214:free",
    name: "DeepSeek V4.1 Flash (Free)",
    provider: "DeepSeek",
    context: 1000000,
    cost: 0,
    toolUse: true,
    description: "Free model with tool calling and long context",
  },
];

export const DEFAULT_MODEL = "deepseek-v4.1-flash-1214";

export const MODEL_STORAGE_KEY = "selected-model";
