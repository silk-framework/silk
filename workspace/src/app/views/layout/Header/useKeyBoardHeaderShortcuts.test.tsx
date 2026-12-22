import React from "react";
import { act, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router-dom";
import { Provider, useDispatch } from "react-redux";
import { ModalContext } from "@eccenca/gui-elements/src/components/Dialog/ModalContext";
import { routerNavigation } from "@ducks/router/navigation";
import configureStore, { AppDispatch } from "../../../store/configureStore";
import { workbenchRoutes } from "../../../RouterOutlet";
import { triggerHotkeyHandler } from "../../shared/HotKeyHandler/HotKeyHandler";
import { useKeyboardHeaderShortcuts } from "./useKeyBoardHeaderShortcuts";
import { workspaceOp } from "@ducks/workspace";
import { setDefaultProjectPageSuffix } from "../../../utils/routerUtils";

jest.mock("../AppLayout/AppLayout", () => ({
    AppLayout: ({ children }: React.PropsWithChildren) => children,
}));
jest.mock("react-i18next", () => ({
    ...jest.requireActual("react-i18next"),
    useTranslation: () => [(key: string) => key],
}));

/** Takes its list filters from the URL, like the list pages do. */
const Page = () => {
    const dispatch = useDispatch<AppDispatch>();
    const { search } = useLocation();
    React.useEffect(() => {
        dispatch(workspaceOp.setupFiltersFromQs(search));
    }, [dispatch, search]);
    useKeyboardHeaderShortcuts();
    return <div>Page</div>;
};

const renderPage = (
    initialEntry: string,
    loadProjectPage: () => Promise<{ default: React.ComponentType }> = async () => ({ default: Page }),
) => {
    const router = createMemoryRouter(
        workbenchRoutes([
            { path: "/", loadPage: async () => ({ default: Page }) },
            { path: "/projects/:projectId", loadPage: loadProjectPage },
            { path: "/projects/:projectId/task/:taskId/:tab?", loadPage: async () => ({ default: Page }) },
        ]),
        { initialEntries: [initialEntry] },
    );
    render(
        <Provider store={configureStore({}, routerNavigation(router))}>
            <ModalContext.Provider value={{ setModalOpen: () => {}, openModalStack: () => undefined }}>
                <RouterProvider router={router} />
            </ModalContext.Provider>
        </Provider>,
    );
    return router;
};

describe("Header shortcuts", () => {
    it("open the project page with the type filter while its code still loads", async () => {
        let loadProjectPage: () => void = () => {};
        const projectPageLoaded = new Promise<{ default: React.ComponentType }>(
            (resolve) => (loadProjectPage = () => resolve({ default: Page })),
        );
        const router = renderPage("/workbench/projects/A/task/T", () => projectPageLoaded);
        await act(async () => {});
        expect(screen.getByText("Page")).toBeInTheDocument();

        act(() => triggerHotkeyHandler("g d"));
        await act(async () => loadProjectPage());

        expect(router.state.location.pathname).toBe("/workbench/projects/A");
        expect(new URLSearchParams(router.state.location.search).get("itemType")).toBe("dataset");
    });

    it("open the workspace with the project filter from a project", async () => {
        const router = renderPage("/workbench/projects/A/task/T");
        await act(async () => {});
        expect(screen.getByText("Page")).toBeInTheDocument();

        act(() => triggerHotkeyHandler("g p"));
        await act(async () => {});

        expect(router.state.location.pathname).toBe("/workbench");
        expect(new URLSearchParams(router.state.location.search).get("itemType")).toBe("project");
    });

    it("filter the project page they are on, keeping its search text", async () => {
        const router = renderPage("/workbench/projects/A?textQuery=abc");
        await act(async () => {});
        expect(screen.getByText("Page")).toBeInTheDocument();

        act(() => triggerHotkeyHandler("g d"));
        await act(async () => {});

        expect(router.state.location.pathname).toBe("/workbench/projects/A");
        const query = new URLSearchParams(router.state.location.search);
        expect(query.get("itemType")).toBe("dataset");
        expect(query.get("textQuery")).toBe("abc");
    });

    describe("with the default project page suffix of DI's configuration", () => {
        beforeEach(() => setDefaultProjectPageSuffix("?itemType=workflow"));
        afterEach(() => setDefaultProjectPageSuffix(""));

        it("open the project page with only their own type filter", async () => {
            const router = renderPage("/workbench/projects/A/task/T");
            await act(async () => {});
            expect(screen.getByText("Page")).toBeInTheDocument();

            act(() => triggerHotkeyHandler("g d"));
            await act(async () => {});

            expect(router.state.location.pathname).toBe("/workbench/projects/A");
            expect(router.state.location.search).toBe("?itemType=dataset");
        });

        it("filter the project page they are on, keeping its search text", async () => {
            const router = renderPage("/workbench/projects/A?itemType=workflow&textQuery=abc");
            await act(async () => {});
            expect(screen.getByText("Page")).toBeInTheDocument();

            act(() => triggerHotkeyHandler("g d"));
            await act(async () => {});

            const query = new URLSearchParams(router.state.location.search);
            expect(query.get("itemType")).toBe("dataset");
            expect(query.get("textQuery")).toBe("abc");
        });
    });
});
