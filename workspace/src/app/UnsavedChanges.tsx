/**
 * Unsaved-changes protection for the whole workbench.
 *
 * Components report unsaved changes with `useUnsavedChanges`; they count while the component is mounted with them.
 * Content that can be closed or replaced (a modal, a tab, a sidebar) gets its own scope via `useUnsavedChangesScope`,
 * wraps its content in `UnsavedChangesBoundary` and closes through `scope.confirmDiscard(action)`.
 * Scopes nest like the UI. `UnsavedChangesProvider` is the root: it blocks navigations that leave the page and
 * warns before the browser tab is closed. Every scope asks in its single `DiscardChangesDialog`.
 */
import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useId,
    useLayoutEffect,
    useRef,
    useState,
    useSyncExternalStore,
} from "react";
import { Location, useBeforeUnload, useBlocker } from "react-router";
import { useTranslation } from "react-i18next";
import { Button, SimpleDialog } from "@eccenca/gui-elements";

type AskToDiscard = (proceed: () => void, cancel: () => void) => void;

/** Collects the unsaved changes of the components inside it and of nested scopes. */
export class UnsavedChangesScope {
    private parent: UnsavedChangesScope | undefined;
    private readonly changes = new Set<string>();
    private readonly children = new Set<UnsavedChangesScope>();
    private readonly listeners = new Set<() => void>();
    private readonly askToDiscard: AskToDiscard | undefined;

    constructor(askToDiscard?: AskToDiscard) {
        this.askToDiscard = askToDiscard;
    }

    hasUnsavedChanges = (): boolean =>
        this.changes.size > 0 || [...this.children].some((child) => child.hasUnsavedChanges());

    /** Runs proceed right away without unsaved changes, otherwise only after the user agreed to discard them. */
    confirmDiscard = (proceed: () => void, cancel: () => void = () => {}): void => {
        if (this.hasUnsavedChanges()) {
            this.discardConfirmation()(proceed, cancel);
        } else {
            proceed();
        }
    };

    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    };

    register(id: string): () => void {
        this.changes.add(id);
        this.notify();
        return () => {
            this.changes.delete(id);
            this.notify();
        };
    }

    attach(child: UnsavedChangesScope): () => void {
        child.parent = this;
        this.children.add(child);
        this.notify();
        return () => {
            child.parent = undefined;
            this.children.delete(child);
            this.notify();
        };
    }

    private discardConfirmation(): AskToDiscard {
        return this.askToDiscard ?? this.parent?.discardConfirmation() ?? ((proceed) => proceed());
    }

    private notify(): void {
        this.listeners.forEach((listener) => listener());
        this.parent?.notify();
    }
}

const UnsavedChangesContext = createContext(new UnsavedChangesScope());

/** Marks the calling component as having unsaved changes, protecting them as long as it is mounted with them. */
export function useUnsavedChanges(hasUnsavedChanges: boolean): void {
    const scope = useContext(UnsavedChangesContext);
    const id = useId();
    useLayoutEffect(() => (hasUnsavedChanges ? scope.register(id) : undefined), [hasUnsavedChanges, id, scope]);
}

/** Creates a scope for content that can be closed or replaced, e.g. a modal or a tab. Render the content in an UnsavedChangesBoundary. */
export function useUnsavedChangesScope(): UnsavedChangesScope {
    const parent = useContext(UnsavedChangesContext);
    const [scope] = useState(() => new UnsavedChangesScope());
    useLayoutEffect(() => parent.attach(scope), [parent, scope]);
    return scope;
}

export function useHasUnsavedChanges(scope: UnsavedChangesScope): boolean {
    return useSyncExternalStore(scope.subscribe, scope.hasUnsavedChanges);
}

export function UnsavedChangesBoundary({ scope, children }: React.PropsWithChildren<{ scope: UnsavedChangesScope }>) {
    return <UnsavedChangesContext.Provider value={scope}>{children}</UnsavedChangesContext.Provider>;
}

interface DiscardChangesDialogProps {
    isOpen: boolean;
    proceed: () => void;
    onClose: () => void;
}

/** Asks whether unsaved changes may be discarded. */
export function DiscardChangesDialog({ isOpen, proceed, onClose }: DiscardChangesDialogProps) {
    const [t] = useTranslation();
    return (
        <SimpleDialog
            data-test-id="project-tab-prompt-modal"
            title={t("common.unsavedChanges.title")}
            size="small"
            isOpen={isOpen}
            onClose={onClose}
            intent="warning"
            actions={[
                <Button key="proceed" disruptive={true} onClick={proceed} id="prompt-proceed">
                    {t("common.action.proceed")}
                </Button>,
                <Button key="cancel" onClick={onClose} id="prompt-cancel">
                    {t("common.action.cancel")}
                </Button>,
            ]}
        >
            <p>{t("common.unsavedChanges.discardWarning")}</p>
        </SimpleDialog>
    );
}

interface PendingDiscard {
    proceed: () => void;
    cancel: () => void;
}

const isSamePathname = (current: Location, next: Location) => current.pathname === next.pathname;

interface UnsavedChangesProviderProps {
    /** Navigations within the same page keep its content, so they need no confirmation. */
    isSamePage?: (current: Location, next: Location) => boolean;
}

/** Protects unsaved changes when the page is left and asks every scope's confirmation in the same dialog. */
export function UnsavedChangesProvider({
    isSamePage = isSamePathname,
    children,
}: React.PropsWithChildren<UnsavedChangesProviderProps>) {
    const pendingDiscard = useRef<PendingDiscard>();
    const [discardDialogOpen, setDiscardDialogOpen] = useState(false);
    const [root] = useState(
        () =>
            new UnsavedChangesScope((proceed, cancel) => {
                pendingDiscard.current?.cancel();
                pendingDiscard.current = { proceed, cancel };
                setDiscardDialogOpen(true);
            }),
    );

    const blocker = useBlocker(
        useCallback(
            ({ currentLocation, nextLocation }) =>
                !isSamePage(currentLocation, nextLocation) && root.hasUnsavedChanges(),
            [isSamePage, root],
        ),
    );
    useEffect(() => {
        if (blocker.state === "blocked") {
            root.confirmDiscard(blocker.proceed, blocker.reset);
        }
    }, [blocker, root]);

    useBeforeUnload(
        useCallback(
            (event) => {
                if (root.hasUnsavedChanges()) {
                    event.preventDefault();
                    event.returnValue = true;
                }
            },
            [root],
        ),
    );

    const answer = (choice: keyof PendingDiscard) => {
        const pending = pendingDiscard.current;
        pendingDiscard.current = undefined;
        setDiscardDialogOpen(false);
        pending?.[choice]();
    };

    return (
        <UnsavedChangesContext.Provider value={root}>
            {children}
            <DiscardChangesDialog
                isOpen={discardDialogOpen}
                proceed={() => answer("proceed")}
                onClose={() => answer("cancel")}
            />
        </UnsavedChangesContext.Provider>
    );
}
