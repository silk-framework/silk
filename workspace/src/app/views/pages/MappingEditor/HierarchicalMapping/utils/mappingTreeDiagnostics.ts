/**
 * Temporary diagnostics for the mapping tree spinner that never disappears in the E2E tests on CI.
 * The steps are kept in `window.__mappingTreeDebug`, which the E2E tests print when a test fails.
 */
interface MappingTreeStep {
    /** Milliseconds since the page was loaded. */
    time: number;
    step: string;
    detail?: string;
}

declare global {
    interface Window {
        __mappingTreeDebug?: MappingTreeStep[];
    }
}

const MAX_STEPS = 200;
const steps: MappingTreeStep[] = (window.__mappingTreeDebug ??= []);

export const recordMappingTreeStep = (step: string, detail?: string): void => {
    steps.push({ time: Math.round(performance.now()), step, detail });
    if (steps.length > MAX_STEPS) {
        steps.shift();
    }
};

const describeError = (error: unknown): string =>
    error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error);

window.addEventListener("error", (event) =>
    recordMappingTreeStep(
        "uncaught error",
        `${event.message} at ${event.filename}:${event.lineno}:${event.colno}\n${describeError(event.error)}`,
    ),
);
window.addEventListener("unhandledrejection", (event) =>
    recordMappingTreeStep("unhandled rejection", describeError(event.reason)),
);
