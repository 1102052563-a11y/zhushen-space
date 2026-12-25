// js-yaml 4.x 在本项目中没有自带类型，只声明协议读写需要的接口。
declare module 'js-yaml' {
  export function dump(value: unknown, options?: {
    noRefs?: boolean;
    lineWidth?: number;
    replacer?: (this: unknown, key: string, value: unknown) => unknown;
  }): string;
  export function load(text: string): unknown;
}
