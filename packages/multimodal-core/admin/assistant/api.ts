/** 原Core HTTP/页寿命/会话/QueryClient的薄消费者；所有POST关闭认证重发，无自动写入重试。 */
import { useCallback } from "react";
import { useCoreRequest } from "@rental-os/platform-admin/core";
import { OPERATOR_ASSISTANT_REQUESTS, operatorAssistantPath, type OperatorAssistantAction } from "../../ai/operator/requests";
import type { z } from "zod";
export function useAssistantApi() {
  const { request, queryKey } = useCoreRequest();
  const call = useCallback(async <T>(action: OperatorAssistantAction, body: unknown, codec: z.ZodType<T>, signal?: AbortSignal) => {
    const data = OPERATOR_ASSISTANT_REQUESTS[action].body.parse(body);
    return codec.parse(await request(operatorAssistantPath(action), { method: "post", data, signal, retryAuthentication: false }));
  }, [request]);
  return { call, queryKey };
}
