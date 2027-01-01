package dev.zian.ideas;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class Computer {
    private static final Pattern ADDRESS = Pattern.compile(
        "(?:http://)?([0-9]{1,3}(?:\\.[0-9]{1,3}){3})(?::8788)?/?", Pattern.CASE_INSENSITIVE);

    static String origin(String input) {
        Matcher match = ADDRESS.matcher(input.trim());
        if (!match.matches()) return null;
        String[] parts = match.group(1).split("\\.");
        for (String part : parts) {
            if (Integer.parseInt(part) > 255 || (part.length() > 1 && part.startsWith("0"))) return null;
        }
        int a = Integer.parseInt(parts[0]);
        int b = Integer.parseInt(parts[1]);
        boolean local = a == 10 || (a == 192 && b == 168) || (a == 172 && b >= 16 && b <= 31)
            || (a == 100 && b >= 64 && b <= 127);
        return local ? "http://" + match.group(1) + ":8788" : null;
    }
}
