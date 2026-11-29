import {
    FunctionsFetchError,
    FunctionsHttpError,
    FunctionsRelayError,
} from "@supabase/supabase-js";

type ErrorResponseBody = {
    message?: unknown;
};

function isErrorResponseBody(value: unknown): value is ErrorResponseBody {
    return typeof value === "object" && value !== null && "message" in value;
}

export async function getEdgeFunctionErrorMessage(
    error: unknown,
    serviceName: string,
    fallback: string,
): Promise<string> {
    if (error instanceof FunctionsHttpError) {
        if (error.context instanceof Response) {
            try {
                const body: unknown = await error.context.clone().json();
                if (isErrorResponseBody(body) && typeof body.message === "string") {
                    return body.message;
                }
            } catch {
                return fallback;
            }
        }

        return fallback;
    }

    if (error instanceof FunctionsFetchError) {
        return `Couldn't reach the ${serviceName}. Check your connection and try again.`;
    }

    if (error instanceof FunctionsRelayError) {
        return `The ${serviceName} is temporarily unavailable. Please try again later.`;
    }

    return fallback;
}
