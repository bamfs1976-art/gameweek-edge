import { useColorScheme } from 'react-native';
import { themes, type Theme } from './tokens';

export { themes, type Theme };
export const useTheme = (): Theme => (useColorScheme() === 'light' ? themes.light : themes.dark);
