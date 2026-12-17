(() => {
    const tree = document.getElementById("configRoot");
    const search = document.getElementById("configRootSearch");
    const searchDelayMs = 250;
    const branchSelector = "details[data-config-path]";
    const storageKey = `silk.configView.expanded:${window.location.pathname}`;
    const branches = tree.querySelectorAll(branchSelector);
    const searchItems = Array.from(tree.querySelectorAll("[data-config-search]"), (element) => ({
        element,
        text: element.textContent,
    }));
    const expandedPaths = readExpandedPaths();

    function readExpandedPaths() {
        try {
            const paths = JSON.parse(window.localStorage.getItem(storageKey));
            return new Set(Array.isArray(paths) ? paths : []);
        } catch {
            return new Set();
        }
    }

    function highlightMatches(element, text, pattern) {
        let content;
        let offset = 0;
        for (const match of pattern ? text.matchAll(pattern) : []) {
            content ??= document.createDocumentFragment();
            const mark = document.createElement("mark");
            mark.textContent = match[0];
            content.append(text.slice(offset, match.index), mark);
            offset = match.index + match[0].length;
        }

        if (content) {
            content.append(text.slice(offset));
            element.replaceChildren(content);
        } else if (element.firstElementChild?.localName === "mark") {
            element.textContent = text;
        }
        return content !== undefined;
    }

    function updateSearch() {
        const query = search.value.trim();
        const pattern = query === "" ? null : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
        const matchingSubtrees = new Set();
        const searchExpanded = new Set();

        for (const { element, text } of searchItems) {
            if (highlightMatches(element, text, pattern)) {
                const owner = element.closest(branchSelector);
                matchingSubtrees.add(owner);
                const matchesLeafKey = element.matches("summary") && !owner.querySelector(branchSelector);
                const ancestor = matchesLeafKey ? owner.parentElement.closest(branchSelector) : owner;
                for (
                    let branch = ancestor;
                    branch && !searchExpanded.has(branch);
                    branch = branch.parentElement.closest(branchSelector)
                ) {
                    searchExpanded.add(branch);
                }
            }
        }

        for (const branch of branches) {
            const row = branch.parentElement;
            // Branches are visited in document order, so a matching parent covers its descendants.
            if (matchingSubtrees.size > 0 && matchingSubtrees.has(row.closest(branchSelector))) {
                matchingSubtrees.add(branch);
            }
            const openedForSearch = searchExpanded.has(branch);
            const hidden = pattern !== null && !matchingSubtrees.has(branch) && !openedForSearch;
            row.toggleAttribute("hidden", hidden);
            branch.open = expandedPaths.has(branch.dataset.configPath) || openedForSearch;
        }
    }

    tree.addEventListener("click", (event) => {
        const summary = event.target.closest("summary[data-config-search]");
        if (!summary || event.defaultPrevented) {
            return;
        }

        // The summary's default click action flips open after this handler.
        const branch = summary.parentElement;
        const path = branch.dataset.configPath;
        if (branch.open) {
            expandedPaths.delete(path);
        } else {
            expandedPaths.add(path);
        }
        try {
            window.localStorage.setItem(storageKey, JSON.stringify([...expandedPaths]));
        } catch {
            // Opening and searching the tree still work when browser storage is unavailable.
        }
    });

    let searchTimeout;
    search.addEventListener("input", () => {
        window.clearTimeout(searchTimeout);
        if (search.value.trim() === "") {
            updateSearch();
        } else {
            searchTimeout = window.setTimeout(updateSearch, searchDelayMs);
        }
    });
    updateSearch();
})();
