# Joins the lines of each paragraph, list item and quote of a Markdown file into one line, for a
# GitHub release, whose notes draw every line break as a break on the page. The changelog stays
# wrapped at 100 columns for reading in the repository.
#
#   awk -f scripts/unwrap-notes.awk notes.md
#
# A line joins the one before it only where GitHub's Markdown, which follows CommonMark, reads the
# two as one run of text:
#
# - A list item (`- `, `* `, `+ `, `1. ` or `1) `) starts a line of its own and keeps its indent,
#   and the lines under it join it. An ordered marker other than 1 starts no list inside a
#   paragraph, so there it joins the paragraph's text.
# - A quote's lines join into one `> ` line, and an alert's marker, such as `> [!NOTE]`, keeps its
#   own line.
# - A hard break, two spaces or an odd run of backslashes at a line's end, keeps its break.
# - Blank lines, headings, rules, tables, HTML comments, link reference definitions and code
#   blocks, fenced or indented, are printed as they are. Spaces or tabs may come before any marker.

# The width of the spaces and tabs a line starts with, a tab reaching the next stop of four.
function indent(line,    i, c, w) {
    w = 0
    for (i = 1; i <= length(line); i++) {
        c = substr(line, i, 1)
        if (c == " ") w++
        else if (c == "\t") w += 4 - w % 4
        else break
    }
    return w
}

# The width of some text, a tab reaching the next stop of four.
function columns(text,    i, w) {
    w = 0
    for (i = 1; i <= length(text); i++) w += substr(text, i, 1) == "\t" ? 4 - w % 4 : 1
    return w
}

# Whether a line ends in a hard break: two spaces, or a backslash that no other one escapes.
function hard_break(line,    n) {
    if (line ~ /  $/) return 1
    n = 0
    while (n < length(line) && substr(line, length(line) - n, 1) == "\\") n++
    return n % 2 == 1
}

# The column a list item's text starts at, which a line under it reaches to stay in it.
function item_text(line,    marker, after, spaces) {
    match(line, /^[ \t]*([-*+]|[0-9]+[.)])/)
    marker = columns(substr(line, 1, RLENGTH))
    after = substr(line, RLENGTH + 1)
    if (after ~ /^[ \t]*$/) return marker + 1
    match(after, /^[ \t]*/)
    spaces = columns(substr(line, 1, length(line) - length(after) + RLENGTH)) - marker
    return spaces > 4 ? marker + 1 : marker + spaces
}

# How deep a quote line is, by the `>` it starts with.
function quote_depth(line,    prefix) {
    match(line, /^([ \t]*>)+/)
    prefix = substr(line, 1, RLENGTH)
    return gsub(/>/, "", prefix)
}

# A line's text with its indent, and in a quote its markers, taken off.
function text_of(line) {
    if (kind == "quote") sub(/^([ \t]*>)+/, "", line)
    sub(/^[ \t]+/, "", line)
    return line
}

# The column the text of the innermost open list item starts at, or 0 outside a list.
function base() {
    return items ? item_at[items] : 0
}

# Prints the held lines from first to last as one, starting a new line after a hard break.
function print_held(first, last,    out, i) {
    if (first > last) return
    out = held[first]
    for (i = first + 1; i <= last; i++) {
        if (hard_break(held[i - 1])) {
            print out
            out = held[i]
        } else {
            sub(/[ \t]+$/, "", out)
            out = out " " text_of(held[i])
        }
    }
    print out
}

function flush() {
    print_held(1, count)
    count = 0
    kind = ""
}

# Holds a line to join, the first line of a run naming what kind of run it is.
function hold(line, what) {
    if (count == 0) kind = what
    held[++count] = line
}

{ sub(/\r$/, "") }

# Inside a fenced code block every line is kept, up to a fence of the same character at least as
# long as the one that opened it.
fence != "" {
    print
    if (match($0, /^[ \t]*(```+|~~~+)[ \t]*$/)) {
        closing = $0
        gsub(/[ \t]/, "", closing)
        if (substr(closing, 1, 1) == substr(fence, 1, 1) && length(closing) >= length(fence))
            fence = ""
    }
    next
}

# Inside an HTML comment every line is kept, up to the one that closes it.
comment {
    print
    if (index($0, "-->")) comment = 0
    next
}

# A table's rows are kept up to the blank line that ends it.
table {
    if ($0 !~ /^[ \t]*$/) {
        print
        next
    }
    table = 0
}

/^[ \t]*$/ {
    flush()
    print
    next
}

{
    width = indent($0)
    # A line that opens a run closes the list items whose text it starts before.
    if (count == 0)
        while (items && width < item_at[items]) items--
    block = width < base() + 4
}

# A line four columns past where text would start is code, where it cannot join a run.
!block && count == 0 {
    print
    next
}

!block {
    hold($0, "paragraph")
    next
}

# A run of backticks opens a fence only when no backtick follows it on its line.
match($0, /^[ \t]*(```+|~~~+)/) {
    opening = substr($0, RSTART, RLENGTH)
    gsub(/[ \t]/, "", opening)
    if (substr(opening, 1, 1) != "`" || index(substr($0, RSTART + RLENGTH), "`") == 0) {
        flush()
        print
        fence = opening
        next
    }
}

/^[ \t]*<!--/ {
    flush()
    print
    if (!index(substr($0, index($0, "<!--") + 4), "-->")) comment = 1
    next
}

# A table's delimiter row, such as `--- | :--:`, makes the line before it the table's header.
/\|/ && /-/ && /^[ \t]*[-|: \t]+$/ && kind != "quote" {
    print_held(1, count - 1)
    if (count > 0) print held[count]
    print
    count = 0
    kind = ""
    table = 1
    next
}

# Headings, a heading's underline, rules and a table's lines are kept as they are.
/^[ \t]*#+([ \t]|$)/ || /^[ \t]*=+[ \t]*$/ || /^[ \t]*\|/ ||
/^[ \t]*(-[ \t]*)(-[ \t]*)(-[ \t]*)+$/ || /^[ \t]*(\*[ \t]*)(\*[ \t]*)(\*[ \t]*)+$/ ||
/^[ \t]*(_[ \t]*)(_[ \t]*)(_[ \t]*)+$/ {
    flush()
    print
    next
}

# A quote's blank lines, an alert's marker and a quoted heading, table or fence keep their lines.
/^[ \t]*>/ {
    depth = quote_depth($0)
    inside = $0
    sub(/^([ \t]*>)+[ \t]?/, "", inside)
    if (inside ~ /^[ \t]*$/ || inside ~ /^\[![A-Za-z]+\][ \t]*$/ ||
        inside ~ /^[ \t]*(#|\||```|~~~)/) {
        flush()
        print
        next
    }
    if (kind != "quote" || depth != quoted || inside ~ /^[ \t]*([-*+]|[0-9]+[.)])([ \t]|$)/)
        flush()
    quoted = depth
    hold($0, "quote")
    next
}

# Link reference definitions keep their own lines.
count == 0 && /^ ? ? ?\[[^]]+\]:/ {
    print
    next
}

match($0, /^[ \t]*([-*+]|[0-9]+[.)])([ \t]|$)/) {
    marker = substr($0, 1, RLENGTH)
    gsub(/[ \t.)]/, "", marker)
    # An ordered list that starts at a number other than 1 cannot break into a paragraph.
    if (marker !~ /^[-*+]$/ && marker + 0 != 1 && count > 0 && !(items && width < base())) {
        hold($0, "paragraph")
        next
    }
    flush()
    while (items && width < item_at[items]) items--
    item_at[++items] = item_text($0)
    hold($0, "item")
    next
}

{ hold($0, "paragraph") }

END { flush() }
