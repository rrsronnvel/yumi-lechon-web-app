import { hasRole, roleAccess } from "./src/utils/roles";
import React from 'react';
import { StyleSheet, View, ActivityIndicator, Text, Pressable } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './src/context/AuthContext';
import LoginScreen from './src/screens/LoginScreen';
import MainShell from './src/components/MainShell';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function RootNavigator() {
  const { isAuthenticated, isLoading, user, logout } = useAuth();

  if (isLoading) {
    return (
      <View style={styles.bootContainer}>
        <ActivityIndicator size="large" color="#FBBF24" />
        <Text style={styles.bootText}>Restoring shift session...</Text>
      </View>
    );
  }

  if (!isAuthenticated) return <LoginScreen />;
  if (hasRole(user?.role, roleAccess.operations)) return <MainShell />;

  return (
    <View style={styles.bootContainer}>
      <Text style={styles.bootText}>Accountant access is available on Web Expenses Ledger only</Text>
      <Pressable accessibilityRole="button" onPress={logout} style={styles.logoutButton}>
        <Text style={styles.bootText}>Logout</Text>
      </Pressable>
    </View>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <SafeAreaProvider>
        <AuthProvider>
          <StatusBar style="light" />
          <RootNavigator />
        </AuthProvider>
      </SafeAreaProvider>
    </QueryClientProvider>
  );
}

const styles = StyleSheet.create({
  bootContainer: {
    flex: 1,
    backgroundColor: '#181312',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  logoutButton: { padding: 12, borderRadius: 8, backgroundColor: '#C81E1E' },
  bootText: {
    textAlign: 'center',
    paddingHorizontal: 16,
    fontSize: 13,
    fontWeight: '600',
    color: '#D6D3D1',
  },
});
