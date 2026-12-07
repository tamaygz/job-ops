// Sidebar CV — two columns: a grey sidebar (name, photo, summary, contact,
// profiles, skills, languages, interests) and a main column (experience,
// education and the remaining sections). Both columns flow across pages.

#let source = json(__RESUME_DATA_PATH__)

// ---------------------------------------------------------------------------
// Data helpers (JSON nulls arrive as `none`)
// ---------------------------------------------------------------------------

#let str-of(dict, key) = {
  let value = dict.at(key, default: none)
  if value == none { "" } else { str(value) }
}
#let with-default(value, fallback) = if value == none { fallback } else { value }
#let list-of(dict, key) = with-default(dict.at(key, default: none), ())

#let section-titles = source.at("sectionTitles", default: none)
#let section-title(key, fallback) = {
  let title = if section-titles == none { "" } else { str-of(section-titles, key) }
  if title == "" { fallback } else { title }
}

// Bullets and summary are pre-escaped Typst markup.
#let markup(s) = eval(s, mode: "markup")

#let link-or-text(url, body) = if url == "" { body } else { link(url, body) }

// Allow long emails/URLs to wrap inside the narrow sidebar instead of running off the page.
#let breakable(s) = s.replace(regex("[@./]"), m => m.text + "\u{200B}")

#let bullets-of(entry) = list-of(entry, "bullets").filter(b => b != none and b != "")

// Older documents only carry "position / location" in the subtitle.
#let entry-position(entry) = {
  if "position" in entry { str-of(entry, "position") } else { str-of(entry, "subtitle").split(" / ").first() }
}
#let entry-location(entry) = {
  let location = if "location" in entry { str-of(entry, "location") } else {
    str-of(entry, "subtitle").split(" / ").slice(1).join(" / ", default: "")
  }
  // Only the city, as in "Jan. 2025 – Present, Barcelona".
  location.split(",").first().trim()
}

#let month-abbreviations = (
  "January": "Jan.", "February": "Feb.", "March": "Mar.", "April": "Apr.",
  "June": "Jun.", "July": "Jul.", "August": "Aug.", "September": "Sep.",
  "October": "Oct.", "November": "Nov.", "December": "Dec.",
)
#let format-date(date) = {
  for (month, short) in month-abbreviations { date = date.replace(month, short) }
  date.replace(regex("\s*\([^)]*\)\s*$"), "").replace(" - ", " – ")
}

// ---------------------------------------------------------------------------
// Style
// ---------------------------------------------------------------------------

#let accent = __PRIMARY_COLOR__
#let ink = __TEXT_COLOR__
#let body-ink = ink.lighten(15%)
#let meta-ink = rgb("#7f7f7f")
#let sidebar-override = __SECONDARY_BACKGROUND_OVERRIDE__
#let sidebar-bg = if sidebar-override == none { rgb("#ededed") } else { sidebar-override }
#let sidebar-width = 40%
#let page-y-margin = 12mm

#let body-fonts = (__BODY_FONT__, "Verdana", "DejaVu Sans")
#let heading-fonts = (__HEADING_FONT__, __BODY_FONT__, "Verdana", "DejaVu Sans")

// Small caps synthesised from uppercase: the fallback fonts have no `smcp` feature.
// DejaVu has no semibold: regular plus a hairline stroke of the text colour reads closer than bold.
#let semibold(fill, body, stroke: 0.4pt) = text(fill: fill, stroke: stroke + fill, body)

#let small-caps(s) = {
  for run in s.matches(regex("\p{Ll}+|[^\p{Ll}]+")).map(m => m.text) {
    if lower(run) == run { text(size: 0.8em, upper(run)) } else { run }
  }
}

// ---------------------------------------------------------------------------
// Sidebar
// ---------------------------------------------------------------------------

#let sidebar-heading(title) = {
  v(18pt, weak: true)
  text(font: heading-fonts, size: 11pt, fill: ink, upper(title))
  v(3pt, weak: true)
  line(length: 45%, stroke: 0.8pt + ink)
  v(8pt, weak: true)
}

// First word large, light and spaced; the rest of the name smaller and bold underneath.
#let sidebar-name(name) = {
  let parts = name.split(" ").filter(p => p != "")
  if parts.len() == 0 { return }
  set par(leading: 0.45em)
  text(font: heading-fonts, size: 24pt, tracking: 4pt, fill: ink, upper(parts.first()))
  if parts.len() > 1 {
    linebreak()
    text(font: heading-fonts, size: 16pt, tracking: 0.5pt, semibold(ink, upper(parts.slice(1).join(" "))))
  }
}

#let sidebar-photo(picture) = {
  let path = str-of(picture, "renderPath")
  if path == "" or picture.at("hidden", default: false) == true { return }
  v(14pt, weak: true)
  layout(area => {
    // The configured size is tuned for one-column headers; the sidebar photo is the hero, so allow twice that.
    let size = calc.min(area.width * 0.85, with-default(picture.at("size", default: none), 80) * 2pt)
    box(width: size, height: size, clip: true, radius: 50%, image(path, width: 100%, height: 100%, fit: "cover"))
  })
}

#let sidebar-intro() = {
  v(16pt)
  sidebar-name(str-of(source, "name"))
  let picture = source.at("picture", default: none)
  if picture != none { sidebar-photo(picture) }
  let headline = str-of(source, "headline")
  if headline != "" {
    v(16pt, weak: true)
    text(size: 11pt, weight: "bold", style: "italic", fill: ink, headline)
  }
  let education = list-of(source, "education")
  let degree = if education.len() > 0 { str-of(education.first(), "subtitle") } else { "" }
  if degree != "" {
    v(10pt, weak: true)
    text(size: 8pt, style: "italic", fill: meta-ink, degree)
  }
}

#let sidebar-summary() = {
  let summary = str-of(source, "summary")
  if summary == "" { return }
  sidebar-heading(section-title("summary", "Profile"))
  set text(size: 7.5pt)
  summary.split("\n").filter(p => p.trim() != "").map(markup).join(linebreak())
}

#let url-key(url) = lower(url.trim()).replace(regex("^https?://(www\.)?"), "").trim("/", at: end)

#let sidebar-contact() = {
  let lines = (str-of(source, "name"), str-of(source, "location")).filter(s => s != "")
  // Profiles get their own block; don't repeat their URLs as contact websites.
  let profile-urls = list-of(source, "profileItems").map(item => url-key(str-of(item, "url"))).filter(u => u != "")
  let contacts = list-of(source, "contactItems").filter(item => {
    str-of(item, "kind") != "website" or url-key(str-of(item, "url")) not in profile-urls
  }).map(item => link-or-text(str-of(item, "url"), breakable(str-of(item, "text"))))
  let custom = list-of(source, "customFieldItems").map(item => {
    let title = str-of(item, "title")
    let value = link-or-text(str-of(item, "url"), breakable(str-of(item, "text")))
    if title == "" { value } else [#small-caps(title) | #value]
  })
  // The name alone is not worth a contact block: it already heads the sidebar.
  if str-of(source, "location") == "" and contacts.len() + custom.len() == 0 { return }
  sidebar-heading(section-title("contact", "Contact"))
  lines.join(linebreak())
  if lines.len() > 0 and contacts.len() + custom.len() > 0 { v(10pt) }
  (contacts + custom).join(linebreak())
}

#let sidebar-profiles() = {
  let items = list-of(source, "profileItems")
  if items.len() == 0 { return }
  sidebar-heading(section-title("profiles", "Profiles"))
  items.map(item => {
    let url = str-of(item, "url")
    let shown = url.replace(regex("^https?://(www\.)?"), "").trim("/", at: end)
    if shown == "" { shown = str-of(item, "username") }
    [#small-caps(str-of(item, "network")) | #link-or-text(url, breakable(shown))]
  }).join(linebreak())
}

#let sidebar-skills() = {
  let groups = list-of(source, "skillGroups").filter(group => {
    str-of(group, "name") != "" or list-of(group, "keywords").len() > 0
  })
  if groups.len() == 0 { return }
  sidebar-heading(section-title("skills", "Skills"))
  set text(size: 7.5pt, fill: ink)
  for group in groups {
    let name = str-of(group, "name")
    let keywords = list-of(group, "keywords").join(", ", default: "")
    // Bold group name so each skill category stands out from its keywords.
    let parts = ()
    if name != "" { parts.push(text(weight: "bold", fill: ink, small-caps(name))) }
    if keywords != "" { parts.push(small-caps(keywords)) }
    block(spacing: 7pt, parts.join([ | ]))
  }
}

#let sidebar-languages() = {
  let languages = list-of(source, "languages")
  if languages.len() == 0 { return }
  sidebar-heading(section-title("languages", "Languages"))
  languages.map(item => {
    let fluency = str-of(item, "fluency")
    text(fill: ink, small-caps(str-of(item, "language")))
    if fluency != "" [ | #fluency]
  }).join(linebreak())
}

#let sidebar-interests() = {
  let interests = list-of(source, "interests")
  if interests.len() == 0 { return }
  sidebar-heading(section-title("interests", "Interests"))
  for item in interests {
    let keywords = list-of(item, "keywords").join(", ", default: "")
    block(spacing: 9pt, (str-of(item, "name"), keywords).filter(s => s != "").join(" | ", default: ""))
  }
}

#let sidebar-sections = (
  profiles: sidebar-profiles,
  skills: sidebar-skills,
  languages: sidebar-languages,
  interests: sidebar-interests,
)

// ---------------------------------------------------------------------------
// Main column
// ---------------------------------------------------------------------------

// Block spacing (not `v`) so the gap above collapses at the top of a page.
#let main-heading(title) = block(sticky: true, above: 15pt, below: 4pt,
  text(font: heading-fonts, size: 13.5pt, tracking: 0.8pt, semibold(accent, upper(title), stroke: 0.5pt)))

#let entry-title(label, url) = {
  set text(font: heading-fonts, size: 9.5pt, tracking: 0.2pt)
  link-or-text(url, semibold(accent, upper(label)))
}

#let meta-line(s) = if s != "" {
  v(3pt, weak: true)
  text(size: 7.5pt, fill: meta-ink, small-caps(s))
}

#let entry-body(bullets, quoted: false) = if bullets.len() > 0 {
  let body = {
    set par(spacing: 0.45em)
    for b in bullets { par(markup(b)) }
  }
  // `above` instead of a `v` so the sticky title block binds to the body.
  block(above: 6pt, if quoted { pad(x: 8%, align(center, body)) } else { pad(left: 4pt, body) })
}

#let entry-block(title, meta, bullets, url: "", quoted: false) = block(breakable: true, above: 4pt, below: 10pt, {
  block(sticky: true, {
    entry-title(title, url)
    meta-line(meta)
  })
  entry-body(bullets, quoted: quoted)
})

#let timeline-entry(entry) = {
  let meta = (format-date(str-of(entry, "date")), entry-location(entry)).filter(s => s != "").join(", ", default: "")
  let title = (str-of(entry, "title"), entry-position(entry)).filter(s => s != "").join(" | ", default: "")
  entry-block(title, meta, bullets-of(entry), url: str-of(entry, "url"))
}

#let award-entry(entry) = {
  let title = (format-date(str-of(entry, "date")), str-of(entry, "title")).filter(s => s != "").join(" | ", default: "")
  entry-block(title, str-of(entry, "subtitle"), bullets-of(entry), url: str-of(entry, "url"))
}

#let reference-entry(entry) = {
  entry-block(str-of(entry, "title"), str-of(entry, "subtitle"), bullets-of(entry), url: str-of(entry, "url"), quoted: true)
}

#let main-section-defaults = (
  experience: ("Professional Experience", timeline-entry),
  education: ("Education", timeline-entry),
  projects: ("Projects", timeline-entry),
  awards: ("Awards", award-entry),
  certifications: ("Certifications", award-entry),
  publications: ("Publications", award-entry),
  volunteer: ("Volunteer", timeline-entry),
  references: ("References", reference-entry),
)

#let main-section(key) = {
  let entries = list-of(source, key)
  if entries.len() == 0 { return }
  let (fallback, render) = main-section-defaults.at(key)
  main-heading(section-title(key, fallback))
  for entry in entries { render(entry) }
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

#set page(
  paper: __PAGE_PAPER__,
  margin: (x: 0pt, y: page-y-margin),
  fill: __BACKGROUND_COLOR__,
  background: place(left + top, rect(width: sidebar-width, height: 100%, fill: sidebar-bg)),
)
#set text(font: body-fonts, size: 8pt, lang: "en", fill: body-ink)
#set par(leading: 0.6em, spacing: 0.6em)

#let section-order = list-of(source, "sectionOrder")

#grid(
  columns: (sidebar-width, 1fr),
  grid.cell(inset: (x: 9mm), align(center, {
    show link: underline
    sidebar-intro()
    sidebar-summary()
    sidebar-contact()
    for key in section-order.filter(k => k in sidebar-sections) { sidebar-sections.at(key)() }
  })),
  grid.cell(inset: (left: 7mm, right: 11mm), {
    for key in section-order.filter(k => k in main-section-defaults) { main-section(key) }
  }),
)
