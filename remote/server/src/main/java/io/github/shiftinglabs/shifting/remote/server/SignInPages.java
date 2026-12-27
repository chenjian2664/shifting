/*
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
package io.github.shiftinglabs.shifting.remote.server;

import com.google.common.collect.ImmutableMap;
import com.google.common.io.Resources;
import io.github.shiftinglabs.shifting.remote.server.SignInProvider.SignedIn;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.Base64;
import java.util.Map;
import java.util.Optional;

import static java.nio.charset.StandardCharsets.UTF_8;
import static java.util.Objects.requireNonNull;
import static java.util.stream.Collectors.joining;
import static org.springframework.web.util.HtmlUtils.htmlEscape;

/**
 * The pages people register and sign in on, drawn with the stylesheet of the service's website and under its menu. A server without a
 * name for its service has no website, and its pages go by its host. They load nothing from elsewhere.
 */
final class SignInPages
{
    private static final String CONTACT = "https://github.com/shifting-labs/shifting/issues";
    /** Without its comments and indents, so all of a page fits what a server may send at once. */
    private static final String STYLE = resource("cloud.css").replaceAll("(?s)/\\*.*?\\*/", "").replaceAll("\\s+", " ");
    /** Shifting's own colors, for the pages of a server without a website: the stylesheet has the service's. */
    private static final String SHIFTING_COLORS = " :root { color-scheme: dark; --sky: var(--paper); --paper: oklch(0.155 0.03 277); --raised: oklch(0.2 0.04 277); "
            + "--muted: oklch(0.72 0.02 277); --accent: oklch(0.56 0.21 277); --on-accent: var(--ink); --press: var(--accent); --on-press: var(--ink); "
            + "--accent-text: oklch(0.78 0.12 277); --glow: oklch(0.6 0.21 277 / 28%); }";
    private static final String SERVICE_MARK = resource("cloud.svg").replaceAll("\\s+", " ").replace("> <", "><").strip();
    private static final String SHIFTING_MARK = """
            <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 100 100" aria-hidden="true">\
            <defs><linearGradient id="tile" x1=".158" y1="-.092" x2=".842" y2="1.092"><stop stop-color="#7C3AED"/><stop offset=".52" stop-color="#9A2EBE"/>\
            <stop offset="1" stop-color="#B92C90"/></linearGradient></defs><rect width="100" height="100" rx="12.121" fill="url(#tile)"/>\
            <circle cx="50" cy="50" r="31.818" fill="none" stroke="#fff" stroke-width="3.03"/>\
            <g stroke="#fff" stroke-width="3.788" stroke-linecap="round"><path d="M37.121 37.879 43.182 62.121M56.818 37.879 62.879 62.121"/>\
            <path stroke="#FACC15" d="M46.97 37.879 53.03 62.121"/></g></svg>""";
    private static final String GOOGLE = """
            <svg viewBox="0 0 24 24" aria-hidden="true">\
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>\
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z"/>\
            <path fill="#FBBC05" d="M5.84 14.09a6.6 6.6 0 0 1 0-4.18V7.07H2.18a11 11 0 0 0 0 9.86z"/>\
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15A10.9 10.9 0 0 0 12 1 11 11 0 0 0 2.18 7.07l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z"/></svg>""";
    private static final String GITHUB = """
            <svg viewBox="0 0 24 24" aria-hidden="true">\
            <path fill="currentColor" d="M12 .3a12 12 0 0 0-3.8 \
            23.38c.6.12.83-.26.83-.57l-.02-2.04c-3.34.72-4.04-1.61-4.04-1.61-.55-1.39-1.34-1.76-1.34-1.76-1.08-.74.09-.73.09-.73 1.2.09 1.84 1.24 1.84 1.24 1.07 1.83 2.8 \
            1.3 3.49 1 .1-.78.42-1.3.76-1.6-2.67-.31-5.47-1.34-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.14-.3-.54-1.52.1-3.18 0 0 1-.32 3.3 1.23a11.5 11.5 0 0 1 6 0c2.28-1.55 \
            3.29-1.23 3.29-1.23.64 1.66.24 2.88.12 3.18a4.65 4.65 0 0 1 1.23 3.22c0 4.61-2.8 5.63-5.48 5.92.42.36.81 1.1.81 2.22l-.01 3.29c0 .31.2.69.82.57A12 12 0 0 0 12 \
            .3"/></svg>""";
    /** Each provider's own mark, by its name in addresses: Google's in its colors, GitHub's in the text's. */
    private static final ImmutableMap<String, String> MARKS = ImmutableMap.of("google", GOOGLE, "github", GITHUB);
    private static final String CHECK = line("<path d=\"M20 6 9 17l-5-5\"/>");
    private static final String DOWNLOAD = line("<path d=\"M12 15V3M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5\"/>");
    private static final String SHARE = line("<path d=\"M12 2v13M16 6l-4-4-4 4M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8\"/>");
    private static final String ARROW = line("<path d=\"M5 12h14M12 5l7 7-7 7\"/>");
    private static final String APPLICATIONS = line("<rect x=\"2\" y=\"4\" width=\"20\" height=\"16\" rx=\"2\"/><path d=\"M10 4v4M2 8h20M6 4v4\"/>");
    /** Hands Shifting its link by itself; the button does so again. */
    private static final String OPENS = "(document.getElementById('open').onclick = () => location.replace(document.getElementById('open').value))()";
    private static final String SENDS = """
            const send = document.getElementById('send');
            send.hidden = !navigator.share;
            send.onclick = () => navigator.share({ url: location.origin }).catch(() => {});""";

    private final RemoteServerProperties properties;
    /** Whom people sign in with here, by their name in addresses; the first is the one to pick. */
    private final ImmutableMap<String, SignInProvider> providers;
    /** Those someone new registers with. */
    private final ImmutableMap<String, SignInProvider> registersWith;
    private final String service;
    /** What every page here has: its styles, its mark, and its name, with the website's menu beside it where there's one. */
    private final String style;
    private final String mark;
    private final String menu;
    /** The color a browser gives its own frame, which is that of the page's top. */
    private final String frame;

    SignInPages(RemoteServerProperties properties, Map<String, SignInProvider> providers, Map<String, SignInProvider> registersWith)
    {
        this.properties = requireNonNull(properties, "properties is null");
        this.providers = ImmutableMap.copyOf(providers);
        this.registersWith = ImmutableMap.copyOf(registersWith);
        boolean website = !properties.name().isEmpty();
        service = website ? properties.name() : properties.host();
        // The fonts are the website's, at this server's own address.
        style = website ? STYLE.replace("url(\"", "url(\"/") : STYLE.substring(STYLE.indexOf(":root {")) + SHIFTING_COLORS;
        mark = website ? SERVICE_MARK : SHIFTING_MARK;
        frame = website ? frame("#89c5f7", " media=\"(prefers-color-scheme: light)\"") + frame("#2a295a", " media=\"(prefers-color-scheme: dark)\"") : frame("#090b19", "");
        menu = website ? """
                <a class="brand" href="/">%s%s</a>
                <nav class="nav" aria-label="Main navigation"><a href="/">Overview</a><a href="/docs.html">Docs</a><a href="/privacy.html">Privacy</a></nav>
                """.formatted(mark, escaped(service)) : "<span class=\"brand\">" + mark + "Shifting</span>\n";
    }

    /** A page as the browser gets it, and the script in it, the only one it may run. */
    record Page(String html, Optional<String> script)
    {
        Page
        {
            requireNonNull(html, "html is null");
            requireNonNull(script, "script is null");
        }
    }

    /** What a page that says how something went leads with: an icon of Lucide's, and whether it's good news. */
    private enum Look
    {
        DONE("", "<path d=\"M20 6 9 17l-5-5\"/>"),
        CANCELLED(" plain", "<path d=\"M18 6 6 18M6 6l12 12\"/>"),
        UNCONFIRMED(" warn", "<path d=\"M12 5v9M12 19h.01\"/>"),
        LATER(" warn", "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M12 6v6l4 2\"/>"),
        BLOCKED(" bad", "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M4.929 4.929 19.07 19.071\"/>");

        private final String tone;
        private final String shape;

        Look(String tone, String shape)
        {
            this.tone = tone;
            this.shape = shape;
        }

        String icon()
        {
            return "<span class=\"big%s\">%s</span>\n".formatted(tone, line(shape));
        }
    }

    /** Why someone who sent the form to register stays on its page. */
    enum Refusal
    {
        NO_CODE,
        UNKNOWN_CODE,
        USED_CODE,
        /** Another site's page sent the form. */
        NOT_OURS,
        FULL,
        TOO_MANY
    }

    /**
     * Where someone makes an account, with an invite code while a new one takes it. The code goes along in the form, never in an address.
     * {@code asker} is of the Shifting they came from, or empty. {@code typed} is the code as they typed it, to correct.
     */
    Page register(String asker, String typed, Optional<Refusal> refusal, boolean onMac)
    {
        String ask = switch (refusal.orElse(null)) {
            case FULL -> card("Sign-up is full for now", "More people get in as we grow. Shifting works without it.", download("btn"));
            case TOO_MANY -> card("Too many tries from your network", "Try again in an hour. That keeps people from guessing codes.", "");
            case NO_CODE -> form(asker, "", Optional.empty())
                    + card("No code yet?", "Ask someone who’s here already. Shifting works without it, only without Chats.", download("btn")) + finePrint();
            case null, default -> form(asker, typed, refusal) + finePrint();
        };
        return page("Create your " + service + " account", entering("Have an account?", "Sign in", "/sign-in", asker), """
                <main class="do">
                <div class="half">
                <h1>Create your <span class="one">%s</span> account</h1>
                %s</div>
                %s</main>
                """.formatted(escaped(service), ask, way(1, "", !asker.isEmpty(), onMac)), Optional.empty());
    }

    private String form(String asker, String typed, Optional<Refusal> refusal)
    {
        return "<form class=\"form\" method=\"post\" action=\"/register\">\n"
                + (asker.isEmpty() ? "" : "<input type=\"hidden\" name=\"key\" value=\"" + asker + "\">\n")
                + (properties.anyoneMaySignUp() ? "" : field(asker, typed, refusal))
                + buttons(registersWith, (kind, with, label) -> "<button class=\"%s\" name=\"with\" value=\"%s\">%s</button>\n".formatted(kind, with, label))
                + "</form>\n";
    }

    private static String field(String asker, String typed, Optional<Refusal> refusal)
    {
        Optional<String> wrong = refusal.flatMap(why -> Optional.ofNullable(switch (why) {
            case UNKNOWN_CODE -> "This code doesn’t work. Check it for typos, or ask for a new one.";
            case USED_CODE -> "This code was used already. Each code makes one account.";
            case NOT_OURS -> "That didn’t come from this page. Type your code here.";
            default -> null;
        }));
        return """
                <div class="ask">
                <label for="code">Invite code</label>
                <input class="in" id="code" name="code" value="%s" placeholder="XXXX-XXXX-XXXX-XXXX" maxlength="64" autofocus
                autocapitalize="characters" autocomplete="off" spellcheck="false" aria-describedby="said"%s>
                <span class="said%s" id="said">%s</span>
                %s</div>
                <div class="or"></div>
                """.formatted(escaped(typed), wrong.isPresent() ? " aria-invalid=\"true\"" : "", wrong.isPresent() ? " bad" : "",
                wrong.orElse("From someone who’s here. Each code works once."),
                refusal.filter(Refusal.USED_CODE::equals)
                        .map(used -> "<p class=\"fine\">Was it you? <a href=\"%s\">Sign in</a></p>\n".formatted(address("/sign-in", asker)))
                        .orElse(""));
    }

    /** What someone agrees to with the click: where nobody's code let them in there's no chat, so nothing of it. */
    private String finePrint()
    {
        String keeps = properties.privacy().isEmpty() ? "" : " <a href=\"%s\" target=\"_blank\">What we keep about you</a>".formatted(escaped(properties.privacy()));
        if (properties.anyoneMaySignUp()) {
            return keeps.isEmpty() ? "" : "<p class=\"fine\">" + keeps.strip() + "</p>\n";
        }
        String kept = properties.keptDays().isEmpty() ? "" : " for " + span(properties.keptDays().getAsInt());
        return """
                <div class="fines">
                <p class="fine">Your account comes with Chats. People find you by your GitHub username, and see how many public repositories you share. %s</p>
                <p class="fine">By creating an account you agree to the rules: no insults, threats, hate, sexual content or spam.%s</p>
                </div>
                """.formatted(properties.name().isEmpty() ? "The server keeps your messages" + kept + ", and whoever runs it can read them."
                : "We keep your messages" + kept + ", and open a chat only when someone in it asks us to.", keeps);
    }

    /** So many days as people say it, and as the apps do: 90 are 3 months. */
    private static String span(int days)
    {
        String unit = days % 365 == 0 ? "year" : days % 30 == 0 ? "month" : "day";
        int count = days / (days % 365 == 0 ? 365 : days % 30 == 0 ? 30 : 1);
        return count + " " + unit + (count == 1 ? "" : "s");
    }

    /** The three steps, with the one at hand lit. {@code inside} for someone who came from Shifting, so has it. */
    private String way(int at, String who, boolean inside, boolean onMac)
    {
        boolean codes = !properties.anyoneMaySignUp();
        String with = registersWith.values().stream().map(SignInProvider::name).collect(joining(" or "));
        String account = at > 1 ? who.isEmpty() ? "" : "You’re " + escaped(who) + "." : "With " + with + (codes ? ", and an invite code for now." : ".");
        String get = inside ? "You have it already." : "The app for your Mac. It needs Apple silicon and macOS 14.";
        String download = at > 1 || inside || !onMac ? "" : "<a class=\"btn sm\" href=\"%s\">%sDownload</a>".formatted(escaped(properties.download()), DOWNLOAD);
        String on = "Open Shifting, turn it on and sign in." + (codes ? " Whoever gave you the code is your first chat." : "");
        return "<ol class=\"way-in\" aria-label=\"Three steps\">\n"
                + step(1, at > 1, at == 1, "Create your account", account, "")
                + step(2, inside, at == 2, "Get Shifting", get, download)
                + step(3, false, false, "Turn on " + escaped(service), on, "")
                + "</ol>\n";
    }

    private static String step(int number, boolean done, boolean now, String title, String text, String more)
    {
        return "<li%s><i>%s</i><div><h2>%s</h2><p>%s</p>%s</div></li>\n"
                .formatted(done ? " class=\"done\"" : now ? " class=\"now\" aria-current=\"step\"" : "", done ? CHECK : "" + number, title, text, more);
    }

    /**
     * On to the app, for someone whose account is ready, or who had one already, whose code then still works. Without a name, the browser no
     * longer says whose the page is.
     */
    Page ready(Optional<String> who, boolean made, boolean codeLeft, boolean onMac)
    {
        String title = who.map(name -> (made ? "Your account is ready, " : "You have an account already, ") + name).orElse("Get Shifting, the app for your Mac");
        String leads = codeLeft ? "Your code wasn’t used. " : "";
        String next = onMac ? """
                <p class="lead">%s</p>
                %s
                <div class="how">
                <figure><div class="mini"><div class="app">%sShifting</div>%s<div class="app"><span>%s</span>Applications</div></div>
                <figcaption>Open the download and <b>drag Shifting to Applications</b>.</figcaption></figure>
                <figure><div class="mini first"><strong>Turn on %s?</strong><em>Turn it on</em></div>
                <figcaption>Open Shifting and <b>turn on %6$s</b>.</figcaption></figure>
                </div>
                <p class="fine">Have Shifting already? <a href="shifting://sign-in?server=%s">Open it</a> and turn on %6$s under Chats.</p>
                """.formatted(leads + (made ? "Now get Shifting, the app for your Mac." : "Get Shifting and turn on " + escaped(service) + "."),
                download("btn primary lg"), SHIFTING_MARK, ARROW, APPLICATIONS, escaped(service), escaped(properties.host()))
                : """
                <p class="lead">%sShifting runs on a Mac. Open this address there, and it leads you on.</p>
                <div class="form">
                <div class="ask"><label for="address">On your Mac</label><input class="in" id="address" value="%s" readonly></div>
                <button class="btn primary full" id="send" type="button" hidden>%sSend it to your Mac</button>
                </div>
                """.formatted(leads, escaped(properties.host()), SHARE);
        String main = "<main class=\"do\">\n<div class=\"half\">\n<h1>" + escaped(title) + "</h1>\n" + next + "</div>\n" + way(2, who.orElse(""), false, onMac) + "</main>\n";
        return page(title, "", main, onMac ? Optional.empty() : Optional.of(SENDS));
    }

    /** Where a person picks whom to sign in with, for the Shifting whose key has this hash, or on the website, without one. */
    Page choose(String asker)
    {
        String key = asker.isEmpty() ? "" : "key=" + asker + "&amp;";
        String buttons = buttons(providers, (kind, with, label) -> "<a class=\"%s\" href=\"/sign-in?%swith=%s\">%s</a>\n".formatted(kind, key, with, label));
        return page("Sign in to " + service, entering("New here?", "Create account", "/register", asker), """
                <main class="mid">
                <h1>Sign in to <span class="one">%s</span></h1>
                <div class="form">
                %s</div>
                <p class="fine">%sWe never see your password.</p>
                </main>
                """.formatted(escaped(service), buttons, providers.size() > 1 ? "Use the one you registered with. " : ""), Optional.empty());
    }

    /** Someone signed in whom nobody here knows: new, or here by the other sign-in. */
    Page newHere(String email, String asker)
    {
        return said(Look.UNCONFIRMED, "No account yet", "There’s none for " + email + (providers.size() > 1 ? ". Did you register with the other one?" : "."),
                "<div class=\"row\"><a class=\"btn primary\" href=\"%s\">Create account</a>%s</div>\n".formatted(address("/register", asker),
                        providers.size() > 1 ? "<a class=\"btn\" href=\"" + address("/sign-in", asker) + "\">Sign in with the other one</a>" : ""));
    }

    /** Someone has an account by this email that this sign-in doesn't open: the other one does, or one they lost. */
    Page otherSignIn(SignedIn person, String asker)
    {
        String with = person.id().substring(0, person.id().indexOf(':'));
        String other = providers.entrySet().stream()
                .filter(provider -> !provider.getKey().equals(with))
                .map(provider -> "<a class=\"btn primary\" href=\"/sign-in?%swith=%s\">Continue with %s</a>"
                        .formatted(asker.isEmpty() ? "" : "key=" + asker + "&amp;", provider.getKey(), provider.getValue().name()))
                .collect(joining());
        return said(Look.UNCONFIRMED, "Sign in the way you registered", person.email() + " has an account, but your " + providers.get(with).name() + " sign-in doesn’t open it.",
                "<div class=\"row\">" + other + "<a class=\"btn\" href=\"" + CONTACT + "\">Contact us</a></div>\n");
    }

    /** Signed in, with the link that tells the Shifting that asked. With other devices in the account, one of them lets this one in first. */
    Page signedIn(String who, boolean nextDevice, String link)
    {
        return opening(Look.DONE, nextDevice ? "You’re signed in, " + who : service + " is on, " + who, "Shifting opens by itself" + (nextDevice ? " to finish." : "."), link);
    }

    /** The same once GitHub said who someone is, for a Mac that asked; {@code here} when that's someone with an account, who Shifting says what to do. */
    Page named(String login, boolean here, String link)
    {
        return here ? opening(Look.UNCONFIRMED, login + " already has an account here", "Shifting opens by itself and says what you can do.", link)
                : opening(Look.DONE, "GitHub is connected", "You’re " + login + " in Chats. Shifting opens by itself.", link);
    }

    Page unnamed(String again)
    {
        return said(Look.UNCONFIRMED, "GitHub didn’t confirm your username", "Try again, or with another GitHub account.", tryAgain(again));
    }

    /** {@code again} is the address that starts the same anew. */
    Page cancelled(String title, String again)
    {
        return said(Look.CANCELLED, title, "Nothing changed. You can try again, or close this tab.", tryAgain(again));
    }

    Page unconfirmed(SignInProvider provider, String again)
    {
        return said(Look.UNCONFIRMED, provider.name() + " didn’t confirm your email", provider.advice(), tryAgain(again));
    }

    /** Over its time, used already, begun in another browser, or a link that isn't whole. */
    Page ended()
    {
        return said(Look.LATER, "This sign-in has ended", "Start again in Shifting, or here.",
                "<div class=\"row\"><a class=\"btn primary\" href=\"/sign-in\">Sign in</a><a class=\"btn\" href=\"/register\">Create account</a></div>\n");
    }

    Page tooMany()
    {
        return said(Look.LATER, "Too many sign-ins from your network", "Try again in an hour.", "");
    }

    Page full()
    {
        return said(Look.LATER, "Sign-up is full for now", "More people get in as we grow. Shifting works without it.", "");
    }

    Page blocked(String email)
    {
        return said(Look.BLOCKED, "This account is blocked", email + " can’t be used here. If that’s a mistake, contact us.",
                "<a class=\"btn\" href=\"" + CONTACT + "\">Contact us</a>\n");
    }

    /** One thing in the middle: what happened, and what to do now. */
    private Page said(Look look, String title, String text, String action)
    {
        return page(title, "", middle(look, title, text, action), Optional.empty());
    }

    /** The link isn't there to copy: whoever is talked into handing it to someone else gives them their account or their name here. */
    private Page opening(Look look, String title, String text, String link)
    {
        return page(title, "", middle(look, title, text, """
                <button class="btn primary lg" id="open" type="button" value="%s">Open Shifting</button>
                <p class="fine">Then you can close this tab.</p>
                """.formatted(escaped(link))), Optional.of(OPENS));
    }

    private static String middle(Look look, String title, String text, String action)
    {
        return "<main class=\"mid\">\n%s<h1>%s</h1>\n<p class=\"lead\">%s</p>\n%s</main>\n".formatted(look.icon(), escaped(title), escaped(text), action);
    }

    private static String card(String title, String text, String action)
    {
        return "<section class=\"form\"><h2>%s</h2><p>%s</p>%s</section>\n".formatted(title, text, action);
    }

    private String download(String kind)
    {
        return "<a class=\"%s\" href=\"%s\">%sDownload Shifting</a>".formatted(kind, escaped(properties.download()), DOWNLOAD);
    }

    private static String tryAgain(String address)
    {
        return "<a class=\"btn primary\" href=\"" + escaped(address) + "\">Try again</a>\n";
    }

    /** This page's address, for the Shifting whose key has this hash, if one led here. */
    private static String address(String page, String asker)
    {
        return asker.isEmpty() ? page : page + "?key=" + asker;
    }

    private static String entering(String question, String label, String page, String asker)
    {
        return "<div class=\"enter\"><span>%s</span><a class=\"btn sm\" href=\"%s\">%s</a></div>\n".formatted(question, address(page, asker), label);
    }

    /** A button for each provider, the first of them in the accent's color. */
    private static String buttons(Map<String, SignInProvider> providers, ProviderButton button)
    {
        StringBuilder buttons = new StringBuilder();
        providers.forEach((with, provider) ->
                buttons.append(button.of(buttons.isEmpty() ? "btn primary full" : "btn full", with, MARKS.get(with) + "Continue with " + provider.name())));
        return buttons.toString();
    }

    private interface ProviderButton
    {
        String of(String kind, String with, String label);
    }

    private Page page(String title, String enter, String main, Optional<String> script)
    {
        return new Page("""
                <!doctype html>
                <html lang="en">
                <head>
                <meta charset="utf-8">
                <meta name="viewport" content="width=device-width, initial-scale=1">
                %s<title>%s</title>
                <link rel="icon" href="data:image/svg+xml;base64,%s">
                <style>%s</style>
                </head>
                <body>
                <div class="wrap">
                <header class="head">
                %s%s</header>
                %s</div>
                %s</body>
                </html>
                """.formatted(frame, escaped(title), Base64.getEncoder().encodeToString(mark.getBytes(UTF_8)), style, menu, enter, main,
                script.map(code -> "<script>" + code + "</script>\n").orElse("")), script);
    }

    private static String frame(String color, String when)
    {
        return "<meta name=\"theme-color\" content=\"%s\"%s>\n".formatted(color, when);
    }

    /** An icon drawn in lines, by its shape. */
    private static String line(String shape)
    {
        return """
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">%s</svg>\
                """.formatted(shape);
    }

    /** Only what HTML needs escaped; the page is UTF-8. */
    private static String escaped(String text)
    {
        return htmlEscape(text, UTF_8.name());
    }

    private static String resource(String name)
    {
        try {
            return Resources.toString(Resources.getResource(name), UTF_8);
        }
        catch (IOException unreadable) {
            throw new UncheckedIOException(unreadable);
        }
    }
}
