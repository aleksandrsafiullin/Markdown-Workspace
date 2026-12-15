import { invoke } from "@tauri-apps/api/core";
import type { AppErrorDto } from "../../domain/errors/app-error";
import { isAppErrorDto } from "./contracts";

export class TauriInvokeError extends Error {
  readonly dto: AppErrorDto;

  constructor(dto: AppErrorDto) {
    super(dto.messageKey);
    this.name = "TauriInvokeError";
    this.dto = dto;
  }
}

export async function invokeCommand<TResponse>(
  command: string,
  payload?: Record<string, unknown>,
): Promise<TResponse> {
  try {
    return await invoke<TResponse>(command, payload);
  } catch (error) {
    if (isAppErrorDto(error)) {
      throw new TauriInvokeError(error);
    }
    throw error;
  }
}
