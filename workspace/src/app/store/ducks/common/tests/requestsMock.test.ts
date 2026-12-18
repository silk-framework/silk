import { requestSearchConfig } from "@ducks/common/requests";
import { commonOp } from "@ducks/common";

jest.mock("@ducks/common/requests", () => ({
    ...jest.requireActual("@ducks/common/requests"),
    requestSearchConfig: jest.fn(() => Promise.reject(new Error("not needed"))),
}));

describe("common requests", () => {
    it("are the same mock for a test and the store operations when mocked on top of the real module", async () => {
        await commonOp.fetchAvailableDTypesAsync("project")(jest.fn());

        expect(requestSearchConfig).toHaveBeenCalledWith("project");
    });
});
