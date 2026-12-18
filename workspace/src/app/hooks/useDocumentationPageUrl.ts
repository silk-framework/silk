import { useTranslation } from "react-i18next";
import { useSelector } from "react-redux";
import { commonSel } from "@ducks/common";
import { APPLICATION_DOCUMENTATION_SERVICE_URL, APPLICATION_ID } from "../constants/base";

/** The URL of a feature's page in the documentation of the branded application, or undefined without a documentation service. */
export const useDocumentationPageUrl = (featureId: string): string | undefined => {
    const { i18n } = useTranslation();
    const { version } = useSelector(commonSel.initialSettingsSelector);

    try {
        return new URL(
            `?${new URLSearchParams({
                lang: i18n.language,
                version: version ?? "unknown",
                origin: APPLICATION_ID(),
            }).toString()}`,
            APPLICATION_DOCUMENTATION_SERVICE_URL() + featureId,
        ).toString();
    } catch {
        return undefined;
    }
};
