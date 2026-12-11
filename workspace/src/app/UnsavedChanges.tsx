import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef } from "react";
import { BlockerFunction, useBeforeUnload, useBlocker } from "react-router";

interface UnsavedChangesGuard {
    message: string;
    shouldBlock?: BlockerFunction;
}

const UnsavedChangesContext = createContext<((guard: UnsavedChangesGuard) => () => void) | null>(null);

export function useUnsavedChanges(isDirty: boolean, message: string, shouldBlock?: BlockerFunction) {
    const register = useContext(UnsavedChangesContext);
    useLayoutEffect(() => {
        if (isDirty) {
            return register?.({ message, shouldBlock });
        }
    }, [isDirty, message, register, shouldBlock]);
}

/** React Router supports a single blocker per router. Editors register their rules here. */
export function UnsavedChangesProvider({ children }: React.PropsWithChildren) {
    const guards = useRef(new Set<UnsavedChangesGuard>());
    const pendingMessage = useRef<string>();
    const register = useCallback((guard: UnsavedChangesGuard) => {
        guards.current.add(guard);
        return () => {
            guards.current.delete(guard);
        };
    }, []);
    const shouldBlock = useCallback<BlockerFunction>((transition) => {
        for (const guard of guards.current) {
            if (!guard.shouldBlock || guard.shouldBlock(transition)) {
                pendingMessage.current = guard.message;
                return true;
            }
        }
        return false;
    }, []);
    const blocker = useBlocker(shouldBlock);

    useEffect(() => {
        if (blocker.state === "blocked") {
            const message = pendingMessage.current;
            if (message !== undefined && window.confirm(message)) {
                blocker.proceed();
            } else {
                blocker.reset();
            }
        }
    }, [blocker]);

    useBeforeUnload(
        useCallback((event) => {
            if (guards.current.size > 0) {
                event.preventDefault();
                event.returnValue = true;
            }
        }, []),
    );

    return <UnsavedChangesContext.Provider value={register}>{children}</UnsavedChangesContext.Provider>;
}
