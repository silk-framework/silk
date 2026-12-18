import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, Location, RouterProvider } from "react-router";
import {
    UnsavedChangesBoundary,
    UnsavedChangesProvider,
    useHasUnsavedChanges,
    useUnsavedChanges,
    useUnsavedChangesScope,
} from "./UnsavedChanges";

jest.mock("react-i18next", () => ({
    ...jest.requireActual("react-i18next"),
    useTranslation: () => [(key: string) => key],
}));

const Editor = ({ name }: { name: string }) => {
    const [unsavedChanges, setUnsavedChanges] = React.useState(false);
    useUnsavedChanges(unsavedChanges);
    return (
        <button onClick={() => setUnsavedChanges((changed) => !changed)}>
            {`${name} ${unsavedChanges ? "changed" : "saved"}`}
        </button>
    );
};

const Panel = ({ name, children }: React.PropsWithChildren<{ name: string }>) => {
    const [open, setOpen] = React.useState(true);
    const scope = useUnsavedChangesScope();
    const unsavedChanges = useHasUnsavedChanges(scope);
    return (
        <UnsavedChangesBoundary scope={scope}>
            <span>{`${name} panel ${unsavedChanges ? "changed" : "saved"}`}</span>
            <button onClick={() => scope.confirmDiscard(() => setOpen(false))}>{`Close ${name} panel`}</button>
            {open ? children : null}
        </UnsavedChangesBoundary>
    );
};

const firstSegment = (location: Location) => location.pathname.split("/")[1];

const renderPage = (page: React.ReactNode, isSamePage?: (current: Location, next: Location) => boolean) => {
    const router = createMemoryRouter(
        [{ path: "*", element: <UnsavedChangesProvider isSamePage={isSamePage}>{page}</UnsavedChangesProvider> }],
        { initialEntries: ["/page/start"] },
    );
    render(<RouterProvider router={router} />);
    return router;
};

const change = (label: string) => fireEvent.click(screen.getByRole("button", { name: label }));
const confirmation = () => document.querySelector('[data-test-id="project-tab-prompt-modal"]');
const proceed = () => fireEvent.click(screen.getByRole("button", { name: "common.action.proceed" }));
const cancel = () => fireEvent.click(screen.getByRole("button", { name: "common.action.cancel" }));
const unloadIsPrevented = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
};

describe("Unsaved changes", () => {
    it("lets the page be left without unsaved changes", async () => {
        const router = renderPage(<Editor name="Editor" />);

        await act(() => router.navigate("/other"));

        expect(router.state.location.pathname).toBe("/other");
        expect(unloadIsPrevented()).toBe(false);
    });

    it("asks before the page is left with unsaved changes", async () => {
        const router = renderPage(<Editor name="Editor" />);
        change("Editor saved");

        await act(() => router.navigate("/other"));
        expect(router.state.location.pathname).toBe("/page/start");
        expect(confirmation()).toBeInTheDocument();
        act(() => cancel());
        expect(router.state.location.pathname).toBe("/page/start");

        await act(() => router.navigate("/other"));
        await act(async () => proceed());
        expect(router.state.location.pathname).toBe("/other");
    });

    it("keeps protecting changes that are still shown after the page was left", async () => {
        const router = renderPage(<Editor name="Editor" />);
        change("Editor saved");
        await act(() => router.navigate("/other"));
        await act(async () => proceed());
        expect(router.state.location.pathname).toBe("/other");

        await act(() => router.navigate("/third"));

        expect(router.state.location.pathname).toBe("/other");
        expect(confirmation()).toBeInTheDocument();
    });

    it("warns before the browser tab is closed with unsaved changes", () => {
        renderPage(<Editor name="Editor" />);
        change("Editor saved");

        expect(unloadIsPrevented()).toBe(true);
    });

    it("does not ask for navigations within the same page", async () => {
        const router = renderPage(
            <Editor name="Editor" />,
            (current, next) => firstSegment(current) === firstSegment(next),
        );
        change("Editor saved");

        await act(() => router.navigate("/page/other-tab"));

        expect(router.state.location.pathname).toBe("/page/other-tab");
        expect(confirmation()).not.toBeInTheDocument();
    });

    it("keeps asking until every component saved its changes", async () => {
        const router = renderPage(
            <>
                <Editor name="First" />
                <Editor name="Second" />
            </>,
        );
        change("First saved");
        change("Second saved");
        change("First changed");

        await act(() => router.navigate("/other"));
        expect(confirmation()).toBeInTheDocument();
        act(() => cancel());

        change("Second changed");
        await act(() => router.navigate("/other"));
        expect(router.state.location.pathname).toBe("/other");
    });

    it("stops asking for a component that is removed", async () => {
        const Toggle = () => {
            const [shown, setShown] = React.useState(true);
            return (
                <>
                    <button onClick={() => setShown(false)}>Remove editor</button>
                    {shown && <Editor name="Editor" />}
                </>
            );
        };
        const router = renderPage(<Toggle />);
        change("Editor saved");
        change("Remove editor");

        await act(() => router.navigate("/other"));

        expect(router.state.location.pathname).toBe("/other");
    });

    it("closes a panel right away without unsaved changes inside it", () => {
        renderPage(
            <>
                <Editor name="Outside" />
                <Panel name="Rule">
                    <Editor name="Inside" />
                </Panel>
            </>,
        );
        change("Outside saved");

        change("Close Rule panel");

        expect(confirmation()).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Inside saved" })).not.toBeInTheDocument();
    });

    it("closes a panel with unsaved changes only after they were discarded", async () => {
        const router = renderPage(
            <>
                <Editor name="Outside" />
                <Panel name="Rule">
                    <Editor name="Inside" />
                </Panel>
            </>,
        );
        change("Outside saved");
        change("Inside saved");
        expect(screen.getByText("Rule panel changed")).toBeInTheDocument();

        change("Close Rule panel");
        act(() => cancel());
        expect(screen.getByRole("button", { name: "Inside changed" })).toBeInTheDocument();

        change("Close Rule panel");
        act(() => proceed());
        expect(screen.queryByRole("button", { name: "Inside changed" })).not.toBeInTheDocument();
        expect(screen.getByText("Rule panel saved")).toBeInTheDocument();

        await act(() => router.navigate("/other"));
        expect(router.state.location.pathname).toBe("/page/start");
    });

    it("lets the page be left once the panel with the only unsaved changes was discarded", async () => {
        const router = renderPage(
            <Panel name="Rule">
                <Editor name="Inside" />
            </Panel>,
        );
        change("Inside saved");
        change("Close Rule panel");
        act(() => proceed());

        await act(() => router.navigate("/other"));

        expect(router.state.location.pathname).toBe("/other");
    });

    it("reports unsaved changes of nested panels to the enclosing panel", () => {
        renderPage(
            <Panel name="Outer">
                <Panel name="Inner">
                    <Editor name="Editor" />
                </Panel>
            </Panel>,
        );

        change("Editor saved");

        expect(screen.getByText("Inner panel changed")).toBeInTheDocument();
        expect(screen.getByText("Outer panel changed")).toBeInTheDocument();
    });
});
