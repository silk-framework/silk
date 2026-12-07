import { fireEvent } from "@testing-library/dom";

const storageKey = `silk.configView.expanded:${window.location.pathname}`;
const searchDelayMs = 250;

function renderConfigView() {
    document.body.innerHTML = `
        <input id="configRootSearch" type="search">
        <div id="configRoot">
            <ul>
                <li>
                    <details data-config-path="server">
                        <summary data-config-search>server</summary>
                        <ul>
                            <li>
                                <details data-config-path="server.host">
                                    <summary data-config-search>host</summary>
                                    <ul>
                                        <li data-config-search>Value: example.org &lt;exampleXorg&gt; example.org</li>
                                        <li data-config-search>Comments: Used for startup</li>
                                        <li data-config-search>Origin: reference.conf</li>
                                    </ul>
                                </details>
                            </li>
                            <li>
                                <details data-config-path="server.port">
                                    <summary data-config-search>port</summary>
                                </details>
                            </li>
                            <li>
                                <details data-config-path="server.tls">
                                    <summary data-config-search>tls</summary>
                                    <ul>
                                        <li>
                                            <details data-config-path="server.tls.mode">
                                                <summary data-config-search>mode</summary>
                                            </details>
                                        </li>
                                    </ul>
                                </details>
                            </li>
                        </ul>
                    </details>
                </li>
                <li>
                    <details data-config-path="other">
                        <summary data-config-search>other</summary>
                    </details>
                </li>
            </ul>
        </div>`;
    jest.isolateModules(() => {
        require("../../../silk-workbench/silk-workbench-core/public/configView.js");
    });
    const [server, host, port, tls, tlsMode, other] = document.querySelectorAll("details");
    const input = document.getElementById("configRootSearch");
    return { server, host, port, tls, tlsMode, other, input };
}

function searchFor(input, value) {
    fireEvent.input(input, { target: { value } });
    jest.advanceTimersByTime(searchDelayMs);
}

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    jest.useRealTimers();
    document.body.replaceChildren();
    window.localStorage.clear();
    jest.restoreAllMocks();
});

it("updates the tree after typing pauses and clears it immediately", () => {
    const { server, host, input } = renderConfigView();

    fireEvent.input(input, { target: { value: "server" } });
    jest.advanceTimersByTime(200);
    expect(document.querySelector("mark")).toBeNull();

    fireEvent.input(input, { target: { value: "host" } });
    jest.advanceTimersByTime(searchDelayMs - 1);
    expect(document.querySelector("mark")).toBeNull();

    jest.advanceTimersByTime(1);
    expect(host.querySelector("mark")).toHaveTextContent("host");
    expect([server.open, host.open]).toEqual([true, false]);

    fireEvent.input(input, { target: { value: "example.org" } });
    expect(host.querySelector("mark")).toHaveTextContent("host");

    fireEvent.input(input, { target: { value: "" } });
    expect(document.querySelector("mark")).toBeNull();
    expect([server.open, host.open]).toEqual([false, false]);
    expect(jest.getTimerCount()).toBe(0);
});

it("keeps matching paths and their ancestors visible and restores hidden paths when cleared", () => {
    window.localStorage.setItem(storageKey, JSON.stringify(["server", "other"]));
    const { server, host, port, other, input } = renderConfigView();
    const [serverKey, hostKey, portKey, otherKey] = [server, host, port, other].map((branch) =>
        branch.querySelector("summary"),
    );

    searchFor(input, "example.org");
    expect(serverKey).toBeVisible();
    expect(hostKey).toBeVisible();
    expect(portKey).not.toBeVisible();
    expect(otherKey).not.toBeVisible();
    expect(host.querySelectorAll("li")[1]).toBeVisible();

    searchFor(input, "other");
    expect(serverKey).not.toBeVisible();
    expect(otherKey).toBeVisible();

    searchFor(input, "no matching text");
    expect(serverKey).not.toBeVisible();
    expect(otherKey).not.toBeVisible();

    fireEvent.input(input, { target: { value: "" } });
    expect(portKey).toBeVisible();
    expect(otherKey).toBeVisible();
    expect([server.open, host.open, other.open]).toEqual([true, false, true]);
});

it("opens a matching parent and lets the user browse its descendants while filtering", () => {
    const { server, host, port, tls, tlsMode, other, input } = renderConfigView();
    const [hostKey, portKey, tlsKey, modeKey, otherKey] = [host, port, tls, tlsMode, other].map((branch) =>
        branch.querySelector("summary"),
    );

    searchFor(input, "server");
    expect(hostKey).toBeVisible();
    expect(portKey).toBeVisible();
    expect(tlsKey).toBeVisible();
    expect(modeKey).not.toBeVisible();
    expect(otherKey).not.toBeVisible();
    expect(Array.from(document.querySelectorAll("mark"), (match) => match.textContent)).toEqual(["server"]);

    tlsKey.click();
    expect(modeKey).toBeVisible();

    searchFor(input, "host");
    expect(hostKey).toBeVisible();
    expect(tlsKey).not.toBeVisible();

    fireEvent.input(input, { target: { value: "" } });
    expect([server.open, tls.open]).toEqual([false, true]);
    expect(otherKey).toBeVisible();
});

it("marks only matching text in keys and metadata, expands ancestors and restores saved expansion when cleared", () => {
    window.localStorage.setItem(storageKey, JSON.stringify(["other"]));
    const { server, host, other, input } = renderConfigView();

    searchFor(input, " OST ");
    expect(server.open).toBe(true);
    expect(host.open).toBe(false);
    const highlightedKey = host.querySelector("summary mark");
    expect(highlightedKey?.textContent).toBe("ost");
    expect(host.querySelector("summary")).toHaveTextContent("host");
    expect(other.open).toBe(true);

    highlightedKey.click();
    expect(host.open).toBe(true);
    highlightedKey.click();
    expect(host.open).toBe(false);

    for (const [query, expectedMatches] of [
        ["EXAMPLE.ORG", ["example.org", "example.org"]],
        ["ED FOR", ["ed for"]],
        ["REFERENCE.CONF", ["reference.conf"]],
    ]) {
        searchFor(input, query);
        expect(host.open).toBe(true);
        expect(Array.from(document.querySelectorAll("mark"), (match) => match.textContent)).toEqual(expectedMatches);
    }

    searchFor(input, "Used startup");
    expect(document.querySelector("mark")).toBeNull();
    expect([server.open, host.open, other.open]).toEqual([false, false, true]);

    searchFor(input, "example.org");
    fireEvent.input(input, { target: { value: "" } });
    expect(document.querySelector("mark")).toBeNull();
    expect(host.querySelector("li")).toHaveTextContent("Value: example.org <exampleXorg> example.org");
    expect([server.open, host.open, other.open]).toEqual([false, false, true]);
});

it("saves manual toggles across visits without saving branches opened by search", () => {
    const { server, other, input } = renderConfigView();
    server.querySelector("summary").click();
    expect(window.localStorage.getItem(storageKey)).toBe('["server"]');

    searchFor(input, "example.org");
    fireEvent.input(input, { target: { value: "" } });
    other.querySelector("summary").click();
    expect(window.localStorage.getItem(storageKey)).toBe('["server","other"]');

    const reopened = renderConfigView();
    expect([reopened.server.open, reopened.host.open, reopened.other.open]).toEqual([true, false, true]);
    reopened.server.querySelector("summary").click();
    expect(window.localStorage.getItem(storageKey)).toBe('["other"]');
});

it("keeps a manual expansion when the search changes immediately afterward", () => {
    const { server, input } = renderConfigView();
    server.querySelector("summary").click();
    searchFor(input, "other");
    expect(server.open).toBe(true);
    expect(window.localStorage.getItem(storageKey)).toBe('["server"]');
});

it("supports search and manual disclosure when browser storage is unavailable", () => {
    const denyStorage = () => {
        throw new DOMException("Storage is unavailable", "SecurityError");
    };
    jest.spyOn(Storage.prototype, "getItem").mockImplementation(denyStorage);
    jest.spyOn(Storage.prototype, "setItem").mockImplementation(denyStorage);
    const { server, host, input } = renderConfigView();
    searchFor(input, "example.org");
    expect([server.open, host.open]).toEqual([true, true]);
    fireEvent.input(input, { target: { value: "" } });
    expect([server.open, host.open]).toEqual([false, false]);
    server.querySelector("summary").click();
    expect(server.open).toBe(true);
});
