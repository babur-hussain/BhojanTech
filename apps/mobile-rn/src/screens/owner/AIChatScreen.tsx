import React, { useState, useRef, useEffect } from 'react';
import {
    View,
    Text,
    TextInput,
    TouchableOpacity,
    ScrollView,
    StyleSheet,
    KeyboardAvoidingView,
    Platform,
    ActivityIndicator,
} from 'react-native';
import { Colors, Spacing, FontSize, Radius, Shadows } from '../../constants/theme';
import { streamApi } from '../../services/api';
import { Endpoints } from '../../constants/api';

interface Message {
    id: string;
    role: 'user' | 'assistant';
    content: string;
}

const INITIAL_MESSAGE: Message = {
    id: 'init',
    role: 'assistant',
    content: 'Hello! I have live access to your restaurant data. Ask me about today’s sales, low stock, menu margins, GST, or top-performing staff.',
};

const QUICK_PROMPTS = [
    "Today's sales summary",
    'Which items are running low?',
    "Suggest today's special",
    'GST collected this month?',
    'Best performing waiter?',
];

export default function AIChatScreen() {
    const [messages, setMessages] = useState<Message[]>([INITIAL_MESSAGE]);
    const [sessionId, setSessionId] = useState(() => `rn_${Date.now()}`);
    const [input, setInput] = useState('');
    const [isStreaming, setIsStreaming] = useState(false);
    const scrollRef = useRef<ScrollView>(null);

    useEffect(() => {
        scrollRef.current?.scrollToEnd({ animated: true });
    }, [messages]);

    const sendMessage = async (text: string) => {
        const trimmed = text.trim();
        if (!trimmed || isStreaming) return;

        const msgId = Date.now().toString();
        const userMsg: Message = { id: `u-${msgId}`, role: 'user', content: trimmed };
        const historyForApi = [...messages.filter((m) => m.id !== 'init'), userMsg].map((m) => ({
            role: m.role,
            content: m.content,
        }));

        setMessages((prev) => [...prev, userMsg]);
        setInput('');
        setIsStreaming(true);

        const assistantId = `a-${msgId}`;
        setMessages((prev) => [...prev, { id: assistantId, role: 'assistant', content: '' }]);

        try {
            await streamApi(
                Endpoints.AI_CHAT,
                { messages: historyForApi, sessionId },
                (chunk) => {
                    setMessages((prev) =>
                        prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + chunk } : m)),
                    );
                },
            );
        } catch (err: any) {
            setMessages((prev) =>
                prev.map((m) =>
                    m.id === assistantId
                        ? { ...m, content: err?.message || 'Error connecting to AI assistant.' }
                        : m,
                ),
            );
        } finally {
            setIsStreaming(false);
        }
    };

    const handleClear = () => {
        if (isStreaming) return;
        setMessages([INITIAL_MESSAGE]);
        setSessionId(`rn_${Date.now()}`);
    };

    return (
        <View style={styles.container}>
            <View style={styles.header}>
                <Text style={styles.eyebrow}>CLAUDE INTELLIGENCE · LIVE DATA</Text>
                <TouchableOpacity style={styles.clearBtn} onPress={handleClear} disabled={isStreaming}>
                    <Text style={styles.clearText}>New Chat</Text>
                </TouchableOpacity>
            </View>

            <KeyboardAvoidingView
                style={{ flex: 1 }}
                behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                keyboardVerticalOffset={90}
            >
                <ScrollView
                    ref={scrollRef}
                    style={styles.chatArea}
                    contentContainerStyle={{ padding: Spacing.lg }}
                >
                    {messages.map((m) => (
                        <View
                            key={m.id}
                            style={[styles.bubble, m.role === 'user' ? styles.userBubble : styles.aiBubble]}
                        >
                            <Text style={[styles.bubbleText, m.role === 'user' ? styles.userText : styles.aiText]}>
                                {m.content}
                            </Text>
                        </View>
                    ))}
                    {isStreaming && messages[messages.length - 1]?.content === '' && (
                        <View style={styles.thinkingRow}>
                            <ActivityIndicator size="small" color={Colors.saffron} />
                            <Text style={styles.thinkingText}>Analyzing live restaurant data...</Text>
                        </View>
                    )}
                </ScrollView>

                <View style={styles.footer}>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chips}>
                        {QUICK_PROMPTS.map((p, i) => (
                            <TouchableOpacity
                                key={i}
                                style={styles.chip}
                                onPress={() => sendMessage(p)}
                                disabled={isStreaming}
                            >
                                <Text style={styles.chipText}>{p}</Text>
                            </TouchableOpacity>
                        ))}
                    </ScrollView>
                    <View style={styles.inputRow}>
                        <TextInput
                            style={styles.input}
                            value={input}
                            onChangeText={setInput}
                            placeholder="Ask about revenue, stock, staff..."
                            placeholderTextColor={Colors.textMuted}
                            multiline
                        />
                        <TouchableOpacity
                            style={[styles.sendBtn, (!input.trim() || isStreaming) && styles.sendBtnDisabled]}
                            onPress={() => sendMessage(input)}
                            disabled={!input.trim() || isStreaming}
                        >
                            <Text style={styles.sendBtnText}>↑</Text>
                        </TouchableOpacity>
                    </View>
                </View>
            </KeyboardAvoidingView>
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: Colors.cream },
    header: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        backgroundColor: Colors.surfaceSubtle,
        paddingVertical: Spacing.md,
        paddingHorizontal: Spacing.lg,
        borderBottomWidth: 1,
        borderBottomColor: Colors.borderLight,
    },
    eyebrow: { fontSize: 10, fontWeight: '700', color: Colors.saffronDark, letterSpacing: 1 },
    headerTitle: { fontSize: FontSize.xl, fontWeight: '800', color: Colors.textPrimary, letterSpacing: -0.4 },
    clearBtn: {
        backgroundColor: Colors.white,
        borderRadius: Radius.full,
        paddingHorizontal: Spacing.md,
        paddingVertical: 6,
        borderWidth: 1,
        borderColor: Colors.borderLight,
    },
    clearText: { fontSize: FontSize.xs, fontWeight: '600', color: Colors.textSecondary },
    chatArea: { flex: 1 },
    bubble: { maxWidth: '84%', borderRadius: Radius.xl, padding: Spacing.md, marginBottom: Spacing.md },
    userBubble: { alignSelf: 'flex-end', backgroundColor: Colors.saffron, ...Shadows.sm },
    aiBubble: {
        alignSelf: 'flex-start',
        backgroundColor: Colors.white,
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.sm,
    },
    bubbleText: { fontSize: FontSize.base, lineHeight: 22 },
    userText: { color: Colors.white, fontWeight: '500' },
    aiText: { color: Colors.textPrimary },
    thinkingRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingVertical: Spacing.xs },
    thinkingText: { fontSize: FontSize.xs, color: Colors.textMuted },
    footer: {
        borderTopWidth: 1,
        borderTopColor: Colors.borderLight,
        backgroundColor: Colors.white,
        paddingHorizontal: Spacing.md,
        paddingBottom: Spacing.sm,
    },
    chips: { paddingVertical: Spacing.sm },
    chip: {
        backgroundColor: Colors.cream,
        borderRadius: Radius.full,
        paddingHorizontal: Spacing.md,
        paddingVertical: 6,
        marginRight: Spacing.sm,
        borderWidth: 1,
        borderColor: Colors.borderLight,
    },
    chipText: { fontSize: FontSize.xs, color: Colors.textSecondary, fontWeight: '600' },
    inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.sm },
    input: {
        flex: 1,
        backgroundColor: Colors.cream,
        borderRadius: Radius.xl,
        paddingHorizontal: Spacing.lg,
        paddingVertical: Spacing.sm,
        fontSize: FontSize.base,
        color: Colors.textPrimary,
        maxHeight: 96,
        borderWidth: 1,
        borderColor: Colors.borderLight,
    },
    sendBtn: {
        backgroundColor: Colors.saffron,
        borderRadius: Radius.full,
        width: 40,
        height: 40,
        justifyContent: 'center',
        alignItems: 'center',
        ...Shadows.sm,
    },
    sendBtnDisabled: { opacity: 0.4 },
    sendBtnText: { color: Colors.white, fontSize: 18, fontWeight: '800' },
});
