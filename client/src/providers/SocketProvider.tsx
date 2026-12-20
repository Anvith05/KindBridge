"use client";

import { createContext, useContext, useEffect, useRef, useState, useCallback, ReactNode } from "react";
import { io, Socket } from "socket.io-client";
import { useAuthStore } from "@/store/useAuthStore";
import toast from "react-hot-toast";
import api from "@/lib/api";

interface NotificationItem {
    _id: string;
    type: string;
    message: string;
    isRead: boolean;
    createdAt: string;
    data?: any;
}

interface SocketContextType {
    notifications: NotificationItem[];
    unreadCount: number;
    fetchNotifications: () => Promise<void>;
    markAsRead: (id: string) => Promise<void>;
    markAllRead: () => Promise<void>;
}

const SocketContext = createContext<SocketContextType>({
    notifications: [],
    unreadCount: 0,
    fetchNotifications: async () => { },
    markAsRead: async () => { },
    markAllRead: async () => { },
});

export const useSocket = () => useContext(SocketContext);

export function SocketProvider({ children }: { children: ReactNode }) {
    const { user, token } = useAuthStore();
    // The live connection lives in a ref: nothing renders from it, it only has
    // to be reachable from the cleanup function.
    const socketRef = useRef<Socket | null>(null);
    const [notifications, setNotifications] = useState<NotificationItem[]>([]);
    const [unreadCount, setUnreadCount] = useState(0);
    // Whether the live socket is up. Drives the polling fallback below.
    const [live, setLive] = useState(false);

    const fetchNotifications = useCallback(async () => {
        if (!token) return;
        try {
            const [notifRes, countRes] = await Promise.all([
                api.get("/api/notifications"),
                api.get("/api/notifications/unread-count"),
            ]);
            setNotifications(notifRes.data);
            setUnreadCount(countRes.data.count);
        } catch { /* ignore */ }
    }, [token]);

    const markAsRead = useCallback(async (id: string) => {
        try {
            await api.patch(`/api/notifications/${id}/read`);
            setNotifications(prev => prev.map(n => n._id === id ? { ...n, isRead: true } : n));
            setUnreadCount(prev => Math.max(0, prev - 1));
        } catch { /* ignore */ }
    }, []);

    const markAllRead = useCallback(async () => {
        try {
            await api.patch("/api/notifications/read-all");
            setNotifications(prev => prev.map(n => ({ ...n, isRead: true })));
            setUnreadCount(0);
        } catch { /* ignore */ }
    }, []);

    useEffect(() => {
        if (!user || !token) {
            if (socketRef.current) {
                socketRef.current.disconnect();
                socketRef.current = null;
            }
            return;
        }

        // Same-origin by default, so the /api rewrite in next.config.ts (or a
        // reverse proxy in production) handles the transport.
        // The JWT goes in the handshake: the server derives the notification
        // rooms from it instead of trusting a client-supplied user id.
        //
        // transports is pinned to WebSocket on purpose. The HTTP long-polling
        // handshake needs sticky sessions — the session lives on the instance
        // that accepted the first request — and a serverless host routes the
        // follow-up polls to whichever instance is free, which breaks it.
        const connection = io(process.env.NEXT_PUBLIC_API_URL || undefined, {
            path: "/api/socket",
            transports: ["websocket"],
            auth: { token },
        });
        socketRef.current = connection;

        connection.on("connect", () => {
            setLive(true);
            // Kept for older servers that still expect an explicit join.
            connection.emit("join", user._id);
            connection.emit("joinRole", user.role);
            // Catch anything emitted while the socket was down.
            fetchNotifications();
        });

        connection.on("disconnect", () => setLive(false));
        connection.on("connect_error", () => setLive(false));

        // Listen for any event and show a toast
        const events = [
            "donation:accepted",
            "donation:pickedUp",
            "donation:delivered",
            "delivery:new",
            "volunteer:rated",
            "verification:update",
        ];

        events.forEach(event => {
            connection.on(event, (data: any) => {
                if (data.message) {
                    toast(data.message, { icon: "🔔", duration: 5000 });
                }
                // Refresh notifications
                fetchNotifications();
            });
        });

        // Initial fetch
        fetchNotifications();

        return () => {
            connection.disconnect();
            socketRef.current = null;
            setLive(false);
        };
    }, [user, token, fetchNotifications]);

    // Polling safety net.
    //
    // Two cases need it. A host without WebSocket upgrades (no live socket at
    // all), and a serverless host where the socket and the request that emits
    // to it can land on different instances — the push is then simply lost.
    // Poll fast when there is no socket, slowly when there is, so a missed
    // event still shows up within a minute and a working socket stays cheap.
    useEffect(() => {
        if (!token) return;

        const intervalMs = live ? 60_000 : 15_000;
        const timer = setInterval(fetchNotifications, intervalMs);
        return () => clearInterval(timer);
    }, [token, live, fetchNotifications]);

    return (
        <SocketContext.Provider value={{
            notifications,
            unreadCount,
            fetchNotifications,
            markAsRead,
            markAllRead,
        }}>
            {children}
        </SocketContext.Provider>
    );
}
