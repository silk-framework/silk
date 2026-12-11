import React from "react";
import { useLocation, useNavigate } from "react-router";

export function withRouteNavigation(Component) {
    return function WithRouteNavigation(props) {
        const location = useLocation();
        const navigate = useNavigate();
        return <Component {...props} location={location} navigate={navigate} />;
    };
}
