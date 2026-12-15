import { createMemoryHistory } from "history";
import { WorkbenchNavigation } from "./navigation";
import routerOps from "./operations";

const testNavigation = (search: string, isNavigating = false) => {
    const history = createMemoryHistory({ initialEntries: [`/workbench?${search}`] });
    const navigate = jest.fn<
        ReturnType<WorkbenchNavigation["navigate"]>,
        Parameters<WorkbenchNavigation["navigate"]>
    >();
    const navigation: WorkbenchNavigation = {
        location: () => ({ ...history.location, key: "test" }),
        isNavigating: () => isNavigating,
        navigate,
    };
    return { navigation, navigate };
};

const updateQuery = (
    search: string,
    query: Parameters<typeof routerOps.setQueryString>[0],
    options?: { preserveKeys?: readonly string[] },
): URL => {
    const { navigation, navigate } = testNavigation(search);
    routerOps.setQueryString(query, options)(jest.fn(), jest.fn(), navigation);
    const target: unknown = navigate.mock.calls[0]?.[0];
    if (typeof target !== "string") {
        throw new Error("Expected navigation to a URL");
    }
    return new URL(target, "http://localhost");
};

it("replaces the query by default, including conversation highlight parameters", () => {
    const url = updateQuery("highlightConversation=c4&context=old&page=1", { page: 2 });
    expect(Array.from(url.searchParams.entries())).toEqual([["page", "2"]]);
});

it("preserves only caller-selected parameters and their decoded values", () => {
    const url = updateQuery(
        "context=chat%201%26two&tags[]=a&tags[]=b&stale=drop&page=1",
        { page: 2 },
        { preserveKeys: ["context", "tags"] },
    );
    expect(url.searchParams.get("context")).toBe("chat 1&two");
    expect(url.searchParams.get("tags")).toBe("a,b");
    expect(url.searchParams.get("page")).toBe("2");
    expect(url.searchParams.has("stale")).toBe(false);
});

it("lets explicit query values override preserved values", () => {
    const url = updateQuery("context=old", { context: "new" }, { preserveKeys: ["context"] });
    expect(url.searchParams.get("context")).toBe("new");
});

it("lets explicit empty values remove preserved parameters", () => {
    const url = updateQuery("context=old&tags=a,b", { context: "", tags: [] }, { preserveKeys: ["context", "tags"] });
    expect(url.search).toBe("");
});

it("does not restore a preserved parameter that has been removed from the current URL", () => {
    const url = updateQuery("page=1", { page: 2 }, { preserveKeys: ["context"] });
    expect(url.searchParams.has("context")).toBe(false);
});

it("leaves the query alone while the router changes to another page", () => {
    const { navigation, navigate } = testNavigation("page=1", true);
    routerOps.setQueryString({ page: 2 })(jest.fn(), jest.fn(), navigation);
    expect(navigate).not.toHaveBeenCalled();
});
