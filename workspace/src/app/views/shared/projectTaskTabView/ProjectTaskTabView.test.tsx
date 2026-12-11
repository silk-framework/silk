import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createBrowserRouter } from "react-router";
import { RouterProvider } from "react-router-dom";
import { UnsavedChangesProvider } from "../../../UnsavedChanges";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { ProjectTaskTabView } from "./ProjectTaskTabView";
import { IProjectTaskView, pluginRegistry } from "../../plugins/PluginRegistry";
import { requestItemLinks } from "@ducks/shared/requests";
import { IItemLink } from "@ducks/shared/typings";
import translations from "../../../../locales/manual/en.json";
import { ModalContext, useModalContext } from "@eccenca/gui-elements";

jest.mock("react-redux", () => ({
    ...jest.requireActual("react-redux"),
    useSelector: () => undefined,
    useDispatch: () => jest.fn(),
}));
jest.mock("../../plugins/PluginRegistry", () => ({ pluginRegistry: { taskViews: jest.fn() } }));
jest.mock("@ducks/shared/requests", () => ({ requestItemLinks: jest.fn() }));
jest.mock("../../../services/errorLogger", () => ({ logError: jest.fn() }));

const i18n = createInstance();
const views: IProjectTaskView[] = [
    {
        id: "editor",
        label: "Workflow editor",
        render: (_projectId, _taskId, actions) => (
            <button onClick={() => actions?.unsavedChanges?.(true)}>Make changes</button>
        ),
    },
    { id: "report", label: "Workflow report", render: () => <div>Report content</div> },
];
const itemLink: IItemLink = { id: "preview", label: "Preview", path: "/preview" };
const externalLink: IItemLink = {
    id: "external",
    label: "External view",
    path: "/external",
    openInNewTab: true,
};

beforeAll(async () => {
    await i18n.init({
        lng: "en",
        resources: { en: { translation: translations } },
        interpolation: { escapeValue: false },
    });
});

beforeEach(() => {
    window.history.replaceState(null, "", "/projects/project/task/task/editor");
    jest.mocked(pluginRegistry.taskViews).mockReturnValue(views);
    const data = [itemLink, externalLink];
    jest.mocked(requestItemLinks).mockResolvedValue({
        data,
        axiosResponse: { data, status: 200, statusText: "OK", headers: {}, config: {} },
    });
});

const routers: ReturnType<typeof createBrowserRouter>[] = [];

afterEach(() => {
    routers.splice(0).forEach((router) => router.dispose());
    jest.clearAllMocks();
});

const renderTabs = (
    props: Partial<React.ComponentProps<typeof ProjectTaskTabView>> = {},
    wrap: (tabs: React.ReactNode) => React.ReactNode = (tabs) => tabs,
) => {
    const router = createBrowserRouter([
        {
            path: "*",
            element: (
                <UnsavedChangesProvider>
                    {wrap(
                        <ProjectTaskTabView
                            taskViewConfig={{ projectId: "project", taskId: "task", pluginId: "workflow" }}
                            {...props}
                        />,
                    )}
                </UnsavedChangesProvider>
            ),
        },
    ]);
    routers.push(router);
    const result = render(
        <I18nextProvider i18n={i18n}>
            <RouterProvider router={router} />
        </I18nextProvider>,
    );
    return { ...result, router };
};

it("names the fullscreen dialog and transfers modality to its discard confirmation", async () => {
    const TrackedTabs = ({ children }: React.PropsWithChildren) => {
        const modalContext = useModalContext();
        return <ModalContext.Provider value={modalContext}>{children}</ModalContext.Provider>;
    };
    renderTabs({ handlerRemoveModal: jest.fn() }, (tabs) => <TrackedTabs>{tabs}</TrackedTabs>);
    const dialog = await screen.findByRole("dialog", { name: "Workflow editor" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    fireEvent.click(screen.getByRole("button", { name: "Make changes" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    const confirmation = await screen.findByRole("alertdialog", { name: "Warning" });
    expect(confirmation).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAttribute("aria-modal", "false");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(dialog).toHaveAttribute("aria-modal", "true"));
});

it.each([
    [undefined, "Task view"],
    ["Customer dataset", "Customer dataset"],
])("names a fullscreen view without a selected tab using %p", async (title, expectedName) => {
    jest.mocked(pluginRegistry.taskViews).mockReturnValue([]);
    jest.mocked(requestItemLinks).mockResolvedValue({
        data: [],
        axiosResponse: { data: [], status: 200, statusText: "OK", headers: {}, config: {} },
    });
    renderTabs({ title, handlerRemoveModal: jest.fn() });
    // wait until the links are loaded and no tab could be selected
    expect(await screen.findByText("No tab available/selected.")).toBeInTheDocument();
    expect(requestItemLinks).toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: expectedName })).toHaveAttribute("aria-modal", "true");
});

it("keeps the fullscreen dialog named when the selected view crashes", async () => {
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
    const consoleLog = jest.spyOn(console, "log").mockImplementation(() => {});
    const consoleWarn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const CrashingView = () => {
        throw new Error("View crashed");
    };
    jest.mocked(pluginRegistry.taskViews).mockReturnValue([
        { id: "editor", label: "Workflow editor", render: () => <CrashingView /> },
    ]);
    try {
        renderTabs({ handlerRemoveModal: jest.fn() });
        const dialog = await screen.findByRole("dialog");
        await waitFor(() => expect(requestItemLinks).toHaveBeenCalled());
        // The error boundary replaced the card including the heading referenced by aria-labelledby
        await waitFor(() => expect(screen.queryByRole("heading", { name: /Workflow editor/ })).not.toBeInTheDocument());
        expect(dialog).toHaveAccessibleName("Task view");
    } finally {
        consoleError.mockRestore();
        consoleLog.mockRestore();
        consoleWarn.mockRestore();
    }
});

it("exposes selected tabs and their labelled panels, keeping external links outside the tablist", async () => {
    renderTabs();
    const editor = await screen.findByRole("tab", { name: "Workflow editor", selected: true });
    const tablist = screen.getByRole("tablist");
    expect(within(tablist).getAllByRole("tab")).toHaveLength(3);
    expect(editor).toHaveAttribute("tabindex", "0");
    expect(editor).not.toHaveAttribute("aria-disabled", "true");
    const panel = screen.getByRole("tabpanel", { name: "Workflow editor" });
    expect(editor).toHaveAttribute("aria-controls", panel.id);
    expect(panel).toHaveAttribute("aria-labelledby", editor.id);
    for (const tab of within(tablist).getAllByRole("tab")) {
        expect(document.getElementById(tab.getAttribute("aria-controls")!)).not.toBeNull();
    }
    const external = screen.getByRole("link", { name: "External view" });
    expect(external).toHaveAttribute("href", "/external");
    expect(external).toHaveAttribute("target", "_blank");
    expect(external).toHaveAttribute("aria-describedby");
    expect(external).toHaveAccessibleDescription("The link will be opened in a new tab");
    expect(external.querySelector("svg")).toBeVisible();
    expect(external.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(tablist).not.toContainElement(external);
});

it("keeps a single inline view and external links available without a tablist", async () => {
    jest.mocked(pluginRegistry.taskViews).mockReturnValue([views[0]]);
    renderTabs({ srcLinks: [externalLink], startWithLink: "editor" });

    expect(await screen.findByRole("link", { name: "External view" })).toHaveAttribute("target", "_blank");
    expect(screen.getByRole("button", { name: "Make changes" })).toBeVisible();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.queryByRole("tabpanel")).not.toBeInTheDocument();
});

it("supports arrow-key focus, Enter/Space activation and tabbing into the panel", async () => {
    const user = userEvent.setup();
    renderTabs();
    const editor = await screen.findByRole("tab", { name: "Workflow editor", selected: true });
    editor.focus();
    await act(() => user.keyboard("{ArrowRight}"));
    const report = screen.getByRole("tab", { name: "Workflow report" });
    expect(report).toHaveFocus();
    expect(editor).toHaveAttribute("aria-selected", "true");
    await act(() => user.keyboard("{Enter}"));
    expect(report).toHaveAttribute("aria-selected", "true");
    expect(editor).toHaveAttribute("aria-selected", "false");
    expect(window.location.pathname).toBe("/projects/project/task/task/report");
    expect(screen.getByRole("tabpanel", { name: "Workflow report" })).toHaveTextContent("Report content");
    await act(() => user.keyboard("{ArrowLeft} "));
    expect(editor).toHaveAttribute("aria-selected", "true");
    await act(() => user.keyboard("{ArrowLeft}"));
    expect(screen.getByRole("tab", { name: "Preview" })).toHaveFocus();
    await act(() => user.keyboard("{ArrowRight}"));
    expect(editor).toHaveFocus();
    await act(() => user.tab());
    expect(screen.getByRole("link", { name: "External view" })).toHaveFocus();
    await act(() => user.tab());
    await act(() => user.tab());
    expect(screen.getByRole("tabpanel", { name: "Workflow editor" })).toHaveFocus();
});

it("preserves the selected tab until an unsaved-change switch is confirmed", async () => {
    const user = userEvent.setup();
    renderTabs();
    const editor = await screen.findByRole("tab", { name: "Workflow editor", selected: true });
    await act(() => user.click(screen.getByRole("button", { name: "Make changes" })));
    await act(() => user.click(screen.getByRole("tab", { name: "Workflow report" })));
    expect(editor).toHaveAttribute("aria-selected", "true");
    await act(() => user.click(screen.getByRole("button", { name: "Cancel" })));
    expect(editor).toHaveAttribute("aria-selected", "true");
    await act(() => user.click(screen.getByRole("tab", { name: "Workflow report" })));
    await act(() => user.click(screen.getByRole("button", { name: "Proceed" })));
    await waitFor(() =>
        expect(screen.getByRole("tab", { name: "Workflow report" })).toHaveAttribute("aria-selected", "true"),
    );
});

it("guards browser Back while the tab discard dialog is pending", async () => {
    const editorPath = window.location.pathname;
    window.history.replaceState({ idx: 0 }, "", "/projects/other?context=chat");
    window.history.pushState({ idx: 1 }, "", editorPath);
    const confirm = jest.spyOn(window, "confirm").mockReturnValue(false);

    try {
        renderTabs();
        fireEvent.click(await screen.findByRole("button", { name: "Make changes" }));
        fireEvent.click(screen.getByRole("tab", { name: "Workflow report" }));
        await screen.findByRole("alertdialog", { name: "Warning" });

        act(() => window.history.back());

        await waitFor(() => {
            expect(confirm).toHaveBeenCalledTimes(1);
            expect(window.location.pathname).toBe(editorPath);
        });
        expect(screen.getByRole("tab", { name: "Workflow editor", selected: true })).toBeInTheDocument();

        fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
        await screen.findByRole("tab", { name: "Workflow report", selected: true });
        expect(window.location.pathname).toBe("/projects/project/task/task/report");
        expect(confirm).toHaveBeenCalledTimes(1);
    } finally {
        confirm.mockRestore();
    }
});

it("allows adding and clearing a query on the current dirty editor without prompting", async () => {
    const confirm = jest.spyOn(window, "confirm").mockReturnValue(false);
    const { router } = renderTabs();
    try {
        fireEvent.click(await screen.findByRole("button", { name: "Make changes" }));
        const editorPath = window.location.pathname;

        await act(() => router.navigate(`${editorPath}?context=chat`));
        expect(window.location.pathname).toBe(editorPath);
        expect(window.location.search).toBe("?context=chat");

        await act(() => router.navigate(editorPath, { replace: true }));
        expect(window.location.pathname).toBe(editorPath);
        expect(window.location.search).toBe("");
        expect(confirm).not.toHaveBeenCalled();
    } finally {
        confirm.mockRestore();
    }
});

it.each(["", "?context=chat"])(
    "requires confirmation before leaving a dirty editor with destination query %p",
    async (search) => {
        const confirm = jest.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
        const { router } = renderTabs();
        try {
            fireEvent.click(await screen.findByRole("button", { name: "Make changes" }));
            const editorPath = window.location.pathname;
            const destination = `/projects/other${search}`;

            await act(() => router.navigate(destination));
            expect(confirm).toHaveBeenCalledTimes(1);
            expect(window.location.pathname).toBe(editorPath);
            expect(screen.getByRole("tab", { name: "Workflow editor", selected: true })).toBeInTheDocument();

            await act(() => router.navigate(destination));
            expect(confirm).toHaveBeenCalledTimes(2);
            expect(window.location.pathname).toBe("/projects/other");
            expect(window.location.search).toBe(search);
        } finally {
            confirm.mockRestore();
        }
    },
);

it("does not render an unused external-link description, and keeps the iframe mounted", async () => {
    jest.mocked(pluginRegistry.taskViews).mockReturnValue([]);
    const secondLink = { ...itemLink, id: "second", label: "Second preview", path: "/second" };
    renderTabs({ srcLinks: [itemLink, secondLink], startWithLink: itemLink });
    const preview = await screen.findByRole("tab", { name: "Preview", selected: true });
    expect(document.querySelector('[id$="-external-link-description"]')).not.toBeInTheDocument();
    const iframe = screen.getByTitle("Preview");
    fireEvent.load(iframe);
    expect(preview).toHaveAttribute("aria-controls", screen.getByRole("tabpanel", { name: "Preview" }).id);
    fireEvent.click(screen.getByRole("tab", { name: "Second preview" }));
    expect(screen.getByTitle("Second preview")).toBe(iframe);
    expect(iframe).toHaveAttribute("src", "/second?inlineView=true");
    expect(screen.getByRole("tabpanel", { name: "Second preview" })).toContainElement(iframe);
});

it("uses unique tab and panel IDs across inline and modal instances", async () => {
    renderTabs();
    renderTabs({ handlerRemoveModal: jest.fn() });
    await waitFor(() =>
        expect(screen.getAllByRole("tab", { name: "Workflow editor", selected: true })).toHaveLength(2),
    );
    const tabs = screen.getAllByRole("tab");
    expect(new Set(tabs.map((tab) => tab.id)).size).toBe(tabs.length);
    for (const tab of tabs) {
        expect(document.getElementById(tab.getAttribute("aria-controls")!)).toHaveAttribute("aria-labelledby", tab.id);
    }
    const externalLinks = screen.getAllByRole("link", { name: "External view" });
    expect(new Set(externalLinks.map((link) => link.getAttribute("aria-describedby"))).size).toBe(2);
    for (const link of externalLinks) {
        expect(link).toHaveAccessibleDescription("The link will be opened in a new tab");
    }
});
