import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, type TextStyle, View, type ViewStyle } from 'react-native';
import { type MarkedStyles, Renderer, useMarkdown } from 'react-native-marked';
import { type Palette, type TypeStyle, useTheme } from '../ui';
import * as tokens from '../ui/theme';

const typeScale = tokens.type;

const CURSOR = '▍';

function Cursor({ color }: { color: string }) {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const id = setInterval(() => setOn((current) => !current), 530);
    return () => clearInterval(id);
  }, []);
  return <Text style={{ color: on ? color : 'transparent' }}>{CURSOR}</Text>;
}

function splitCursor(text: string, accent: string): ReactNode {
  const index = text.indexOf(CURSOR);
  if (index === -1) {
    return text;
  }
  return (
    <>
      {text.slice(0, index)}
      <Cursor color={accent} />
      {text.slice(index + CURSOR.length)}
    </>
  );
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

class HouseRenderer extends Renderer {
  private readonly c: Palette;
  private readonly onAppLink: ((path: string) => void) | undefined;

  constructor(c: Palette, onAppLink?: (path: string) => void) {
    super({ selectable: true });
    this.c = c;
    this.onAppLink = onAppLink;
  }

  override link(children: string | ReactNode[], href: string, styles?: TextStyle, title?: string): ReactNode {
    const onAppLink = this.onAppLink;
    if (onAppLink === undefined || !href.startsWith('/') || href.startsWith('//')) {
      return super.link(children, href, styles, title);
    }
    return (
      <Text
        key={this.getKey()}
        accessibilityRole="link"
        accessibilityLabel={title ?? (typeof children === 'string' ? children : undefined)}
        onPress={() => onAppLink(href)}
        style={styles}
      >
        {children}
      </Text>
    );
  }

  override text(text: string | ReactNode[], styles?: TextStyle): ReactNode {
    return (
      <Text selectable key={this.getKey()} style={styles}>
        {typeof text === 'string' ? splitCursor(text, this.c.accent) : text}
      </Text>
    );
  }

  override escape(text: string, styles?: TextStyle): ReactNode {
    return this.text(text, styles);
  }

  override codespan(text: string, styles?: TextStyle): ReactNode {
    return (
      <Text selectable key={this.getKey()} style={styles}>
        {` ${text.replace(CURSOR, '')} `}
        {text.includes(CURSOR) ? <Cursor color={this.c.accent} /> : null}
      </Text>
    );
  }

  override code(text: string, language?: string, containerStyle?: ViewStyle, textStyle?: TextStyle): ReactNode {
    const streaming = text.includes(CURSOR);
    const body = text.replace(CURSOR, '').replace(/\n$/, '');
    const label = language?.trim() ?? '';
    return (
      <View key={this.getKey()} style={containerStyle}>
        {label.length > 0 ? (
          <Text style={[typeScale.micro, styles.codeLabel, { color: this.c.ink3 }]}>{label}</Text>
        ) : null}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.codeScroll}>
          <Text selectable style={textStyle}>
            {body}
            {streaming ? <Cursor color={this.c.accent} /> : null}
          </Text>
        </ScrollView>
      </View>
    );
  }

  override hr(): ReactNode {
    return <View key={this.getKey()} style={[styles.hr, { backgroundColor: this.c.line }]} />;
  }

  override blockquote(children: ReactNode[], style?: ViewStyle): ReactNode {
    return (
      <View key={this.getKey()} style={style}>
        {children}
      </View>
    );
  }

  override listItem(children: ReactNode[]): ReactNode {
    return (
      <View key={this.getKey()} style={styles.listItem}>
        {children}
      </View>
    );
  }

  override list(
    ordered: boolean,
    li: ReactNode[],
    _listStyle?: ViewStyle,
    _textStyle?: TextStyle,
    startIndex?: number,
  ): ReactNode {
    const start = startIndex ?? 1;
    return (
      <View key={this.getKey()} style={styles.list}>
        {li.map((item, index) => (
          <View key={this.getKey()} style={styles.listRow}>
            <Text style={[typeScale.mono, styles.marker, { color: this.c.ink3 }]}>
              {ordered ? pad(start + index) : '–'}
            </Text>
            {item}
          </View>
        ))}
      </View>
    );
  }

  override table(header: ReactNode[][], rows: ReactNode[][][]): ReactNode {
    const rule = { borderColor: this.c.line };
    return (
      <View key={this.getKey()} style={[styles.table, rule]}>
        <View style={[styles.tableRow, rule, { backgroundColor: this.c.sunken }]}>
          {header.map((cell) => (
            <View key={this.getKey()} style={[styles.tableCell, rule]}>
              {cell}
            </View>
          ))}
        </View>
        {rows.map((row) => (
          <View key={this.getKey()} style={[styles.tableRow, rule]}>
            {row.map((cell) => (
              <View key={this.getKey()} style={[styles.tableCell, rule]}>
                {cell}
              </View>
            ))}
          </View>
        ))}
      </View>
    );
  }
}

function textStyle(style: TypeStyle, color: string): TextStyle {
  return { ...style, color };
}

function markedStyles(c: Palette): MarkedStyles {
  const body = textStyle(typeScale.body, c.ink);
  const heading = (fontSize: number, lineHeight: number, letterSpacing: number): TextStyle => ({
    fontFamily: typeScale.heading.fontFamily,
    fontSize,
    lineHeight,
    letterSpacing,
    color: c.ink,
    marginTop: 12,
    marginBottom: 0,
    paddingBottom: 0,
    borderBottomWidth: 0,
  });
  return {
    text: body,
    paragraph: { paddingVertical: 0 },
    strong: { ...body, fontFamily: typeScale.bodyStrong.fontFamily, fontWeight: 'normal' },
    em: { ...body, fontStyle: 'italic' },
    strikethrough: { ...body, textDecorationLine: 'line-through' },
    link: { ...body, color: c.accent, textDecorationLine: 'underline', fontStyle: 'normal' },
    h1: heading(26, 32, -0.4),
    h2: heading(21, 28, -0.3),
    h3: heading(18, 24, -0.2),
    h4: heading(16, 22, 0),
    h5: heading(16, 22, 0),
    h6: heading(16, 22, 0),
    codespan: {
      ...typeScale.mono,
      fontSize: 14,
      lineHeight: 25,
      color: c.ink,
      backgroundColor: c.sunken,
      fontStyle: 'normal',
      fontWeight: 'normal',
    },
    code: {
      backgroundColor: c.sunken,
      borderWidth: 1,
      borderColor: c.line,
      padding: 0,
      minWidth: '100%',
    },
    codeText: { ...typeScale.code, color: c.ink, fontStyle: 'normal', fontWeight: 'normal' },
    blockquote: {
      borderLeftWidth: 2,
      borderLeftColor: c.lineStrong,
      paddingLeft: 16,
      gap: 12,
      opacity: 1,
    },
    li: { ...body, flexShrink: 1 },
    table: { borderWidth: 1, borderColor: c.line },
    tableRow: { flexDirection: 'row' },
    tableCell: { padding: 8 },
  };
}

export interface MarkdownProps {
  value: string;
  streaming?: boolean;
  onAppLink?: (path: string) => void;
}

export function Markdown({ value, streaming = false, onAppLink }: MarkdownProps) {
  const { c, scheme } = useTheme();
  const options = useMemo(
    () => ({
      renderer: new HouseRenderer(c, onAppLink),
      styles: markedStyles(c),
      colorScheme: scheme,
      theme: { colors: { code: c.sunken, link: c.accent, text: c.ink, border: c.line } },
    }),
    [c, scheme, onAppLink],
  );
  const blocks = useMarkdown(streaming ? `${value}${CURSOR}` : value, options);
  return <View style={styles.root}>{blocks}</View>;
}

const styles = StyleSheet.create({
  root: { gap: 14 },
  codeLabel: { position: 'absolute', top: 8, right: 12, zIndex: 1 },
  codeScroll: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 16, minWidth: '100%' },
  hr: { height: 1, marginVertical: 4 },
  list: { gap: 6 },
  listRow: { flexDirection: 'row', alignItems: 'flex-start' },
  marker: { width: 28, lineHeight: 25 },
  listItem: { flex: 1, minWidth: 0, gap: 6 },
  table: { borderTopWidth: 1, borderLeftWidth: 1 },
  tableRow: { flexDirection: 'row', borderBottomWidth: 1 },
  tableCell: { flex: 1, paddingHorizontal: 12, paddingVertical: 8, borderRightWidth: 1 },
});
