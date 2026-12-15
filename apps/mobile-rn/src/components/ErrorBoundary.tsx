import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView } from 'react-native';
import { Colors, Spacing, FontSize, Radius, Shadows } from '../constants/theme';

interface ErrorBoundaryProps {
    children: React.ReactNode;
    resetKey?: string;
}

interface ErrorBoundaryState {
    hasError: boolean;
    errorMessage: string;
}

export default class ErrorBoundary extends React.Component<
    ErrorBoundaryProps,
    ErrorBoundaryState
> {
    state: ErrorBoundaryState = {
        hasError: false,
        errorMessage: '',
    };

    static getDerivedStateFromError(error: Error): ErrorBoundaryState {
        return {
            hasError: true,
            errorMessage: error?.message || 'Unexpected error occurred',
        };
    }

    componentDidUpdate(prevProps: ErrorBoundaryProps) {
        if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
            this.setState({ hasError: false, errorMessage: '' });
        }
    }

    componentDidCatch(error: Error) {
        console.warn('[ErrorBoundary]', error?.message);
    }

    handleReset = () => {
        this.setState({ hasError: false, errorMessage: '' });
    };

    render() {
        if (this.state.hasError) {
            return (
                <View style={styles.container}>
                    <View style={styles.card}>
                        <Text style={styles.emoji}>⚠️</Text>
                        <Text style={styles.title}>Something went wrong</Text>
                        <ScrollView style={styles.msgScroll}>
                            <Text style={styles.message}>{this.state.errorMessage}</Text>
                        </ScrollView>
                        <TouchableOpacity style={styles.btn} onPress={this.handleReset}>
                            <Text style={styles.btnText}>Reload Screen</Text>
                        </TouchableOpacity>
                    </View>
                </View>
            );
        }
        return this.props.children;
    }
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: Colors.cream,
        justifyContent: 'center',
        padding: Spacing.xxl,
    },
    card: {
        backgroundColor: Colors.white,
        borderRadius: Radius.xxl,
        padding: Spacing.xxl,
        alignItems: 'center',
        borderWidth: 1,
        borderColor: Colors.borderLight,
        ...Shadows.card,
    },
    emoji: { fontSize: 44, marginBottom: Spacing.sm },
    title: { fontSize: FontSize.xl, fontWeight: '800', color: Colors.textPrimary, marginBottom: Spacing.sm },
    msgScroll: { maxHeight: 140, width: '100%', marginBottom: Spacing.xl },
    message: { fontSize: FontSize.sm, color: Colors.textSecondary, textAlign: 'center', lineHeight: 20 },
    btn: {
        backgroundColor: Colors.saffron,
        borderRadius: Radius.lg,
        paddingHorizontal: Spacing.xxl,
        paddingVertical: Spacing.md,
    },
    btnText: { color: Colors.white, fontSize: FontSize.base, fontWeight: '700' },
});
