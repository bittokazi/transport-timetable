// settings/index.js
import appConfig from "./../common/config";
import { APP_VERSION, BUILD_VERSION } from "../common/version";

AppSettingsPage({
    state: {
        isLoggedIn: false,
    },

    checkTokenValidity(props) {
        const accessToken = props.settingsStorage.getItem("access_token");
        const expiryTime = props.settingsStorage.getItem("token_expiry_time");

        if (accessToken && expiryTime) {
            const currentTime = Date.now();
            if (currentTime < Number(expiryTime)) {
                return true;
            }
        }
        return false;
    },

    build(props) {
        const isTokenValid = this.checkTokenValidity(props);
        console.log("Token Valid:", isTokenValid);

        const sectionTitleStyle = {
            fontSize: "14px",
            fontWeight: "600",
            color: "#6e6e73",
            textTransform: "uppercase",
            letterSpacing: "0.5px",
            marginBottom: "8px",
            marginTop: "20px",
            paddingLeft: "4px",
            display: "block",
            width: "100%",
        };

        const cardStyle = {
            padding: "16px",
            backgroundColor: "#ffffff",
            borderRadius: "12px",
            marginBottom: "12px",
            boxShadow: "0 1px 3px rgba(0,0,0,0.05)",
        };

        const bodyTextStyle = {
            color: "#3a3a3c",
            fontSize: "13px",
            lineHeight: "1.45",
            display: "block",
            width: "100%",
        };

        const subHeadingStyle = {
            color: "#1c1c1e",
            fontSize: "14px",
            fontWeight: "600",
            marginBottom: "4px",
            display: "block",
            width: "100%",
        };

        const featureItem = (title, description, isLast = false) =>
            View(
                {
                    style: {
                        marginBottom: isLast ? "0px" : "10px",
                        paddingBottom: isLast ? "0px" : "10px",
                        borderBottom: isLast ? "none" : "1px solid #f0f0f2",
                    },
                },
                [
                    Text(
                        {
                            style: {
                                color: "#1c1c1e",
                                fontSize: "14px",
                                fontWeight: "600",
                                display: "block",
                                marginBottom: "2px",
                            },
                        },
                        [title]
                    ),
                    Text({ style: bodyTextStyle }, [description]),
                ]
            );

        return View(
            {
                style: {
                    padding: "16px",
                    backgroundColor: "#f4f5f7",
                    minHeight: "100vh",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "space-between",
                },
            },
            [
                View({}, [
                    // Section 1: Manage Account
                    Text({ style: sectionTitleStyle }, ["Manage Account"]),
                    View(
                        {
                            style: {
                                padding: "12px 16px",
                                backgroundColor: "#e9f2ff",
                                borderRadius: "10px",
                                marginBottom: "12px",
                                borderLeft: "4px solid #007AFF",
                            },
                        },
                        [
                            Text(
                                {
                                    style: {
                                        color: "#0040dd",
                                        fontSize: "13px",
                                        lineHeight: "1.4",
                                        display: "block",
                                        width: "100%",
                                    },
                                },
                                ["To manage your account or see usage and update profile information, please click the Management & Portal button below."]
                            ),
                        ]
                    ),

                    Link(
                        { source: `${appConfig.url}/app/login` },
                        [
                            View(
                                {
                                    style: {
                                        padding: "12px 16px",
                                        backgroundColor: "#ffffff",
                                        borderRadius: "12px",
                                        marginBottom: "12px",
                                        boxShadow: "0 1px 3px rgba(0,0,0,0.05)",
                                    },
                                },
                                [
                                    Text(
                                        {
                                            style: {
                                                color: "#007AFF",
                                                fontSize: "16px",
                                                fontWeight: "500",
                                            },
                                        },
                                        ["Account Management & Portal"]
                                    ),
                                ]
                            ),
                        ]
                    ),

                    // Section 2: Watch Authorization
                    Text({ style: sectionTitleStyle }, ["Watch Authorization"]),
                    View(
                        {
                            style: {
                                padding: "12px 16px",
                                backgroundColor: "#eef9f2",
                                borderRadius: "10px",
                                marginBottom: "12px",
                                borderLeft: "4px solid #34c759",
                            },
                        },
                        [
                            Text(
                                {
                                    style: {
                                        color: "#1b5e30",
                                        fontSize: "13px",
                                        lineHeight: "1.4",
                                        display: "block",
                                        width: "100%",
                                    },
                                },
                                ["To create account and sync your watch with your authenticated account, click the connect button below."]
                            ),
                        ]
                    ),

                    View({ style: cardStyle }, [
                        isTokenValid
                            ? Button({
                                label: "Disconnect Account (Log Out)",
                                style: {
                                    backgroundColor: "#ff3b30",
                                    color: "#ffffff",
                                    borderRadius: "8px",
                                    padding: "12px",
                                    fontWeight: "600",
                                    border: "none",
                                },
                                onClick: () => {
                                    props.settingsStorage.removeItem("access_token");
                                    props.settingsStorage.removeItem("token_expiry_time");
                                },
                            })
                            : Auth({
                                label: "Connect Watch Account",
                                authorizeUrl: `${appConfig.url}/oauth/authorize`,
                                requestTokenUrl: `${appConfig.url}/oauth/token`,
                                clientId: appConfig.clientId,
                                scope: "openid profile email",
                                pkce: true,
                                onAccessToken: (data) => {
                                    if (data && data.access_token) {
                                        props.settingsStorage.setItem(
                                            "access_token",
                                            data.access_token
                                        );
                                        const expiresInSeconds = data.expires_in || 3600;
                                        const expiryTimestamp =
                                            Date.now() + expiresInSeconds * 1000;
                                        props.settingsStorage.setItem(
                                            "token_expiry_time",
                                            expiryTimestamp.toString()
                                        );
                                    }
                                },
                            }),
                    ]),

                    // Section 3: Setup Guide & FAQ
                    Text({ style: sectionTitleStyle }, ["Setup Guide & FAQ"]),
                    View({ style: cardStyle }, [
                        Text({ style: subHeadingStyle }, ["How to pair your watch"]),
                        Text(
                            {
                                style: {
                                    ...bodyTextStyle,
                                    marginBottom: "12px",
                                },
                            },
                            [
                                "1. Tap \"Connect Watch Account\" above — you can create a new account or sign in directly from there to connect your watch.\n" +
                                "2. Open Transport Timetable on your watch — it will sync automatically.\n\n" +
                                "No other external app is needed. Everything works directly through the Zepp app.\n" +
                                "You can also manage your account anytime using \"Account Management & Portal\"."
                            ]
                        ),

                        View(
                            {
                                style: {
                                    padding: "12px",
                                    backgroundColor: "#fff8e6",
                                    borderRadius: "8px",
                                    borderLeft: "4px solid #ff9500",
                                },
                            },
                            [
                                Text(
                                    {
                                        style: {
                                            color: "#8a5300",
                                            fontSize: "13px",
                                            fontWeight: "600",
                                            display: "block",
                                            marginBottom: "4px",
                                        },
                                    },
                                    ["Bluetooth link not working?"]
                                ),
                                Text(
                                    {
                                        style: {
                                            color: "#6b4200",
                                            fontSize: "13px",
                                            lineHeight: "1.45",
                                            display: "block",
                                            width: "100%",
                                        },
                                    },
                                    [
                                        "If the watch says the connection or Bluetooth link failed:\n" +
                                        "• Open the Zepp app on your phone and keep it in the foreground for a few seconds, then tap \"Retry Link\" on the watch.\n" +
                                        "• Check that your phone has an active internet connection and Bluetooth is turned on.\n" +
                                        "• Ensure the Zepp app is allowed to run in the background (disable battery optimization for Zepp).\n" +
                                        "• If it stays stuck, restart both your phone and watch to reset the Bluetooth bridge.\n" +
                                        "• Tip: If you have saved trips, you can still open them using \"Show Saved Trips (Offline)\"."
                                    ]
                                ),
                            ]
                        ),
                    ]),

                    // Section 4: Features
                    Text({ style: sectionTitleStyle }, ["Features"]),
                    View({ style: cardStyle }, [
                        featureItem(
                            "Current Location",
                            "Automatically use your current location as a starting point for route planning."
                        ),
                        featureItem(
                            "Route Planning",
                            "Search and select origin and destination locations to plan your journey."
                        ),
                        featureItem(
                            "Departure Scheduling",
                            "Choose your preferred departure date and time for accurate trip queries."
                        ),
                        featureItem(
                            "Routes & Trip Details",
                            "View available public transport routes along with transfers and leg-by-leg trip details."
                        ),
                        featureItem(
                            "Favorite Places",
                            "Save favorite places for quick reuse in future searches."
                        ),
                        featureItem(
                            "Route Maps",
                            "Browse route maps on your watch and review journey information at a glance."
                        ),
                        featureItem(
                            "Saved Trips (Offline)",
                            "Save trips directly on your watch to view them anytime, even without an active connection.",
                            true
                        ),
                    ]),

                    // Section 5: Feedback
                    Text({ style: sectionTitleStyle }, ["Feedback"]),
                    View({ style: cardStyle }, [
                        Text(
                            {
                                style: {
                                    ...bodyTextStyle,
                                    marginBottom: "10px",
                                },
                            },
                            ["Have a bug report, feature request, or suggestion? Share it with us directly."]
                        ),
                        Link(
                            { source: "https://transport-timetable.bittokazi.com/app/dashboard/feedback" },
                            [
                                View(
                                    {
                                        style: {
                                            padding: "10px 14px",
                                            backgroundColor: "#e9f2ff",
                                            borderRadius: "8px",
                                            textAlign: "center",
                                        },
                                    },
                                    [
                                        Text(
                                            {
                                                style: {
                                                    color: "#007AFF",
                                                    fontSize: "14px",
                                                    fontWeight: "600",
                                                },
                                            },
                                            ["Send Feedback"]
                                        ),
                                    ]
                                ),
                            ]
                        ),
                    ]),

                    // Section 6: About & Credits
                    Text({ style: sectionTitleStyle }, ["About"]),
                    View({ style: cardStyle }, [
                        View(
                            {
                                style: {
                                    marginBottom: "12px",
                                    paddingBottom: "12px",
                                    borderBottom: "1px solid #f0f0f2",
                                },
                            },
                            [
                                Text({ style: subHeadingStyle }, ["Developer"]),
                                Text({ style: bodyTextStyle }, ["Bitto Kazi"]),
                                Link(
                                    { source: "mailto:bitto.kazi@gmail.com" },
                                    [
                                        Text(
                                            {
                                                style: {
                                                    color: "#007AFF",
                                                    fontSize: "13px",
                                                    marginTop: "4px",
                                                    display: "block",
                                                },
                                            },
                                            ["bitto.kazi@gmail.com"]
                                        ),
                                    ]
                                ),
                            ]
                        ),

                        View(
                            {
                                style: {
                                    marginBottom: "10px",
                                },
                            },
                            [
                                Text({ style: bodyTextStyle }, ["🚆 Transit data provided by"]),
                                Link(
                                    { source: "https://transitous.org/sources/" },
                                    [
                                        Text(
                                            {
                                                style: {
                                                    color: "#007AFF",
                                                    fontSize: "13px",
                                                    fontWeight: "600",
                                                    marginTop: "2px",
                                                    display: "block",
                                                },
                                            },
                                            ["Transitous"]
                                        ),
                                    ]
                                ),
                            ]
                        ),

                        View({}, [
                            Text({ style: bodyTextStyle }, ["🌍 Map contributors"]),
                            Link(
                                { source: "https://www.openstreetmap.org/copyright" },
                                [
                                    Text(
                                        {
                                            style: {
                                                color: "#007AFF",
                                                fontSize: "13px",
                                                fontWeight: "600",
                                                marginTop: "2px",
                                                display: "block",
                                            },
                                        },
                                        ["© OpenStreetMap"]
                                    ),
                                ]
                            ),
                        ]),
                    ]),
                ]),

                // Footer displaying both app version and backend build version, centered
                View(
                    {
                        style: {
                            padding: "24px 0 12px 0",
                            textAlign: "center",
                            width: "100%",
                        },
                    },
                    [
                        Text(
                            {
                                style: {
                                    color: "#8e8e93",
                                    fontSize: "13px",
                                    marginBottom: "4px",
                                    display: "block",
                                    textAlign: "center",
                                    width: "100%",
                                },
                            },
                            [`Transport Timetable • v${APP_VERSION}`]
                        ),
                        Text(
                            {
                                style: {
                                    color: "#aeaeb2",
                                    fontSize: "11px",
                                    display: "block",
                                    textAlign: "center",
                                    width: "100%",
                                },
                            },
                            [`Build Version • ${BUILD_VERSION}`]
                        ),
                    ]
                ),
            ]
        );
    },
});
