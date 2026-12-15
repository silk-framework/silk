import React from "react";
import { act, renderHook } from "@testing-library/react";
import { useSearch } from "./useSearch";

const type = (result: { current: ReturnType<typeof useSearch> }, value: string) =>
    act(() => result.current.onChange({ target: { value } } as React.ChangeEvent<HTMLInputElement>));

const finishDelay = () => act(() => jest.advanceTimersByTime(500));

describe("useSearch", () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it("searches once typing has paused", () => {
        const onSearch = jest.fn();
        const { result } = renderHook(() => useSearch({ onSearch, searchQuery: "" }));

        type(result, "abc");
        expect(onSearch).not.toHaveBeenCalled();
        finishDelay();

        expect(onSearch).toHaveBeenCalledTimes(1);
        expect(onSearch).toHaveBeenCalledWith("abc");
    });

    it("does not search for a query it is given, e.g. from the URL", () => {
        const onSearch = jest.fn();
        const { result, rerender } = renderHook(({ searchQuery }) => useSearch({ onSearch, searchQuery }), {
            initialProps: { searchQuery: "from URL" },
        });
        finishDelay();
        rerender({ searchQuery: "other from URL" });
        finishDelay();

        expect(onSearch).not.toHaveBeenCalled();
        expect(result.current.query).toBe("other from URL");
    });

    it("searches for an emptied search field", () => {
        const onSearch = jest.fn();
        const { result } = renderHook(() => useSearch({ onSearch, searchQuery: "abc" }));

        type(result, "");
        finishDelay();

        expect(onSearch.mock.calls).toEqual([[""]]);
    });

    it("searches for a query changed outside the search field, e.g. cleaned of invisible characters", () => {
        const onSearch = jest.fn();
        const { result } = renderHook(() => useSearch({ onSearch, searchQuery: "" }));

        act(() => result.current.changeQuery("cleaned"));
        finishDelay();

        expect(onSearch.mock.calls).toEqual([["cleaned"]]);
        expect(result.current.query).toBe("cleaned");
    });

    it("drops a pending search when the search bar unmounts", () => {
        const onSearch = jest.fn();
        const { result, unmount } = renderHook(() => useSearch({ onSearch, searchQuery: "" }));

        type(result, "abc");
        unmount();
        finishDelay();

        expect(onSearch).not.toHaveBeenCalled();
    });

    it("drops a pending search when the search is cleared", () => {
        const onSearch = jest.fn();
        const { result } = renderHook(() => useSearch({ onSearch, searchQuery: "" }));

        type(result, "abc");
        act(() => result.current.onClear());
        finishDelay();

        expect(onSearch.mock.calls).toEqual([[""]]);
        expect(result.current.searchPending()).toBe(false);
    });

    it("searches only once when Enter is pressed before the delay has passed", () => {
        const onSearch = jest.fn();
        const { result } = renderHook(() => useSearch({ onSearch, searchQuery: "" }));

        type(result, "abc");
        act(() => result.current.onEnter());
        finishDelay();

        expect(onSearch.mock.calls).toEqual([["abc"]]);
        expect(result.current.searchPending()).toBe(false);
    });

    it("calls the current search handler", () => {
        const firstHandler = jest.fn();
        const currentHandler = jest.fn();
        const { result, rerender } = renderHook(({ onSearch }) => useSearch({ onSearch, searchQuery: "" }), {
            initialProps: { onSearch: firstHandler },
        });

        type(result, "abc");
        rerender({ onSearch: currentHandler });
        finishDelay();

        expect(firstHandler).not.toHaveBeenCalled();
        expect(currentHandler).toHaveBeenCalledWith("abc");
    });
});
