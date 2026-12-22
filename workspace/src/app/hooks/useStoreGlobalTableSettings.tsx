import { SortModifierType } from "@ducks/workspace/typings";
import React from "react";

const DEFAULT_PAGE_SIZE = 10;

const defaultConfig: GlobalTableBaseConfig = {
    pageSize: DEFAULT_PAGE_SIZE,
    sortBy: "",
    sortOrder: "ASC",
};

export const defaultGlobalTableSettings: GlobalTableSettings = {
    activities: { ...defaultConfig, pageSize: 25 },
    workbench: { ...defaultConfig },
    files: { ...defaultConfig, pageSize: 5 },
    changes: { ...defaultConfig, pageSize: 25, sortBy: "time", sortOrder: "DESC" },
} as const;

export type GlobalTableBaseConfig = {
    pageSize?: number;
    sortBy?: string;
    sortOrder?: SortModifierType;
};

export interface GlobalTableSettings {
    activities: GlobalTableBaseConfig;
    workbench: GlobalTableBaseConfig;
    files: GlobalTableBaseConfig;
    changes: GlobalTableBaseConfig;
}

const LOCAL_STORAGE_KEYS = {
    GLOBAL_TABLE_SETTINGS: "global_table_settings",
};

export type GlobalTableTypes = "workbench" | "files" | "activities" | "changes";

/** The page size of a table, falling back to the table's default for settings stored without one. */
export const tablePageSize = (table: GlobalTableTypes, settings: GlobalTableBaseConfig | undefined): number =>
    settings?.pageSize ?? defaultGlobalTableSettings[table].pageSize ?? DEFAULT_PAGE_SIZE;

interface GlobalTableSettingFunctions {
    /** Set the table settings for a specific global table. Specify table explicitly, else it will be derived from the path if possible. */
    updateGlobalTableSettings: (settings: GlobalTableBaseConfig, explicitKey?: GlobalTableTypes) => void;
    globalTableSettings: GlobalTableSettings;
}

/** Hook that returns the current global table settings and a function to change these.
 *
 * Do NOT use this hook directly, instead use the GlobalTableContext! */
export const useStoreGlobalTableSettings: () => GlobalTableSettingFunctions = () => {
    // Return the current global settings from local storage or if not existing default values
    const getGlobalTableSettings = React.useCallback(() => {
        const storedSettings = localStorage.getItem(LOCAL_STORAGE_KEYS.GLOBAL_TABLE_SETTINGS);
        return !storedSettings ? defaultGlobalTableSettings : JSON.parse(storedSettings);
    }, []);
    const [globalTableSettings, setGlobalTableSettings] = React.useState(getGlobalTableSettings);

    // Extracts the table key from the location path
    const extractTableKey = (): GlobalTableTypes => {
        const page = location.pathname.split("/").slice(-1)[0];
        return page === "activities" || page === "changes" ? page : "workbench";
    };
    const updateGlobalTableSettings = React.useCallback(
        (settings: GlobalTableBaseConfig, customKey?: GlobalTableTypes) => {
            const tableKey = customKey ?? extractTableKey();
            const globalTableSettings = getGlobalTableSettings();
            const newSettings: GlobalTableSettings = {
                ...globalTableSettings,
                [tableKey]: {
                    ...globalTableSettings[tableKey],
                    ...settings,
                },
            };
            localStorage.setItem(LOCAL_STORAGE_KEYS.GLOBAL_TABLE_SETTINGS, JSON.stringify(newSettings));
            setGlobalTableSettings(newSettings);
        },
        [getGlobalTableSettings],
    );

    return {
        updateGlobalTableSettings,
        globalTableSettings,
    };
};
