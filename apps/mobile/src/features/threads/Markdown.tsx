import { useLinkTo } from '@react-navigation/native';
import { isValidElement, type ReactNode, useEffect, useMemo, useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, type TextStyle, View, type ViewStyle } from 'react-native';
import { type MarkedStyles, Renderer, useMarkdown } from 'react-native-marked';
import { fonts, type Palette, typography, useTheme } from '../../lib/theme';
import { imageText, type LinkHandlers, linkPress } from './markdown-links';

const CURSOR = '▍';

function Cursor({ color }: { color: string }) {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const id = setInterval(() => setOn((current) => !current), 530);
    return () => clearInterval(id);
  }, []);
  return <Text style={{ color: on ? color : 'transparent' }}>{CURSOR}</Text>;
}

function splitCursor(text: string, color: string): ReactNode {
  const index = text.indexOf(CURSOR);
  if (index === -1) {
    return text;
  }
  return (
    <>
      {text.slice(0, index)}
      <Cursor color={color} />
      {text.slice(index + CURSOR.length)}
    </>
  );
}

function nodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(nodeText).join('');
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return nodeText(node.props.children);
  }
  return '';
}

class ThreadRenderer extends Renderer {
  private readonly c: Palette;
  private readonly handlers: LinkHandlers;

  constructor(c: Palette, handlers: LinkHandlers) {
    super({ selectable: true });
    this.c = c;
    this.handlers = handlers;
  }

  override link(children: string | ReactNode[], href: string, styles?: TextStyle): ReactNode {
    const press = linkPress(href, this.handlers);
    if (press === null) {
      return (
        <Text selectable key={this.getKey()} style={[styles, { color: this.c.foreground, textDecorationLine: 'none' }]}>
          {nodeText(children)}
        </Text>
      );
    }
    return (
      <Text selectable key={this.getKey()} accessibilityRole="link" onPress={press} style={styles}>
        {children}
      </Text>
    );
  }

  override image(_uri: string, alt?: string, _style?: unknown, title?: string): ReactNode {
    const text = imageText(alt, title);
    if (text.length === 0) {
      return null;
    }
    return (
      <Text selectable key={this.getKey()} style={{ color: this.c.foregroundMuted, fontFamily: fonts.regular }}>
        {text}
      </Text>
    );
  }

  override linkImage(href: string, _imageUrl: string, alt?: string, _style?: unknown, title?: string): ReactNode {
    const text = imageText(alt, title) || href;
    return this.link(text, href, { ...typography.body, fontFamily: fonts.regular, color: this.c.primaryText });
  }

  override text(text: string | ReactNode[], styles?: TextStyle): ReactNode {
    return (
      <Text selectable key={this.getKey()} style={styles}>
        {typeof text === 'string' ? splitCursor(text, this.c.primary) : text}
      </Text>
    );
  }

  override escape(text: string, styles?: TextStyle): ReactNode {
    return this.text(text, styles);
  }

  override codespan(text: string, styles?: TextStyle): ReactNode {
    return (
      <Text selectable key={this.getKey()} style={styles}>
        {` ${text.replace(CURSOR, '')} `}
        {text.includes(CURSOR) ? <Cursor color={this.c.primary} /> : null}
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
          <Text
            style={[typography.caption, styles.codeLabel, { color: this.c.foregroundMuted, fontFamily: fonts.medium }]}
          >
            {label}
          </Text>
        ) : null}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.codeScroll}>
          <Text selectable style={textStyle}>
            {body}
            {streaming ? <Cursor color={this.c.primary} /> : null}
          </Text>
        </ScrollView>
      </View>
    );
  }

  override hr(): ReactNode {
    return <View key={this.getKey()} style={[styles.hr, { backgroundColor: this.c.border }]} />;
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
            <Text style={[typography.body, styles.marker, { color: this.c.foreground, fontFamily: fonts.regular }]}>
              {ordered ? `${start + index}.` : '•'}
            </Text>
            {item}
          </View>
        ))}
      </View>
    );
  }

  override table(header: ReactNode[][], rows: ReactNode[][][]): ReactNode {
    const rule = { borderColor: this.c.border };
    return (
      <ScrollView key={this.getKey()} horizontal showsHorizontalScrollIndicator={false}>
        <View style={styles.table}>
          <View style={[styles.tableRow, rule]}>
            {header.map((cell) => (
              <View key={this.getKey()} style={styles.tableCell}>
                {cell}
              </View>
            ))}
          </View>
          {rows.map((row) => (
            <View key={this.getKey()} style={[styles.tableRow, rule]}>
              {row.map((cell) => (
                <View key={this.getKey()} style={styles.tableCell}>
                  {cell}
                </View>
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
    );
  }
}

function markedStyles(c: Palette): MarkedStyles {
  const body: TextStyle = { ...typography.body, fontFamily: fonts.regular, color: c.foreground };
  const heading = (role: 'title' | 'headline' | 'body'): TextStyle => ({
    ...typography[role],
    fontFamily: fonts.bold,
    color: c.foreground,
    marginTop: 6,
    marginBottom: 0,
    paddingBottom: 0,
    borderBottomWidth: 0,
  });
  return {
    text: body,
    paragraph: { paddingVertical: 0 },
    strong: { ...body, fontFamily: fonts.bold, fontWeight: 'normal' },
    em: { ...body, fontStyle: 'italic' },
    strikethrough: { ...body, textDecorationLine: 'line-through' },
    link: { ...body, color: c.primaryText, textDecorationLine: 'underline', fontStyle: 'normal' },
    h1: heading('title'),
    h2: heading('title'),
    h3: heading('headline'),
    h4: heading('body'),
    h5: heading('body'),
    h6: heading('body'),
    codespan: {
      fontFamily: fonts.mono,
      fontSize: 14,
      lineHeight: 23,
      color: c.foreground,
      backgroundColor: c.mdInlineCodeBackground,
      fontStyle: 'normal',
      fontWeight: 'normal',
    },
    code: {
      backgroundColor: c.mdCodeBackground,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 14,
      padding: 0,
      minWidth: '100%',
      overflow: 'hidden',
    },
    codeText: { fontFamily: fonts.mono, fontSize: 13, lineHeight: 20, color: c.foreground, fontStyle: 'normal' },
    blockquote: {
      borderLeftWidth: 3,
      borderLeftColor: c.mdBlockquoteBorder,
      paddingLeft: 14,
      gap: 10,
      opacity: 1,
    },
    li: { ...body, flexShrink: 1 },
    table: { borderWidth: 0 },
    tableRow: { flexDirection: 'row' },
    tableCell: { padding: 0 },
  };
}

export interface MarkdownProps {
  value: string;
  streaming?: boolean;
}

export function Markdown({ value, streaming = false }: MarkdownProps) {
  const { c, scheme } = useTheme();
  const linkTo = useLinkTo();
  const options = useMemo(
    () => ({
      renderer: new ThreadRenderer(c, {
        openWeb: (href) => void Linking.openURL(href).catch(() => undefined),
        openApp: (path) => {
          try {
            linkTo(path);
          } catch {
            // linkTo throws for a path no screen handles; such a link does nothing.
          }
        },
      }),
      styles: markedStyles(c),
      colorScheme: scheme,
      theme: { colors: { code: c.mdCodeBackground, link: c.primaryText, text: c.foreground, border: c.border } },
    }),
    [c, scheme, linkTo],
  );
  const blocks = useMarkdown(streaming ? `${value}${CURSOR}` : value, options);
  return <View style={styles.root}>{blocks}</View>;
}

const styles = StyleSheet.create({
  root: { gap: 12 },
  codeLabel: { paddingHorizontal: 14, paddingTop: 10 },
  codeScroll: { paddingHorizontal: 14, paddingVertical: 12, minWidth: '100%' },
  hr: { height: StyleSheet.hairlineWidth, marginVertical: 4 },
  list: { gap: 6 },
  listRow: { flexDirection: 'row', alignItems: 'flex-start' },
  marker: { width: 22 },
  listItem: { flex: 1, minWidth: 0, gap: 6 },
  table: { minWidth: '100%' },
  tableRow: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth },
  tableCell: { minWidth: 96, flex: 1, paddingRight: 16, paddingVertical: 10 },
});
