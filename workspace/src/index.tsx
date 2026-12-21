import "react-app-polyfill/stable";

import React from "react";
import { createRoot } from "react-dom/client";
import { Provider } from "react-redux";
import { createBrowserRouter } from "react-router";
import ErrorBoundary from "./app/ErrorBoundary";
import registerGlobalListeners from "./global";
import App from "./app/App";
import configs from "./configs";
import appRoutes from "./app/appRoutes";
import { workbenchRoutes } from "./app/RouterOutlet";
import { createPlugin } from "./app/services/pluginApi";
import configureStore from "./app/store/configureStore";
import { routerNavigation } from "./app/store/ducks/router/navigation";

// Register the message-bus handlers used by the mapping editor.
import "./app/views/pages/MappingEditor/SilkStore/silkStore";
// Temporary: records uncaught errors from the start for the mapping tree diagnostics.
import "./app/views/pages/MappingEditor/HierarchicalMapping/utils/mappingTreeDiagnostics";
import "./language";

Object.freeze(Object.prototype);

const bootstrapApp = () => {
    const rootDIv = document.getElementById("root");
    if (!rootDIv) return null;
    const router = createBrowserRouter(workbenchRoutes(appRoutes));
    const store = configureStore(configs.dev, routerNavigation(router));
    const root = createRoot(rootDIv);
    root.render(
        <ErrorBoundary>
            <Provider store={store}>
                <App router={router} />
            </Provider>
        </ErrorBoundary>,
    );
};

// @Note: Keep order of function
// Register Global Events and properties
registerGlobalListeners();
// Bootstrap plugins from settings.js
configs.plugins.forEach((plugin) => createPlugin(plugin));

// Bootstrap the React application
bootstrapApp();
