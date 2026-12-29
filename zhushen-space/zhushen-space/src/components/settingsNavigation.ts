import { createContext } from 'react';

export const OpenApiLibrary = createContext<(() => void) | null>(null);
