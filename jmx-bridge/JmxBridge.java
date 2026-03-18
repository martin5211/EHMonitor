import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.io.UnsupportedEncodingException;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import javax.management.MBeanAttributeInfo;
import javax.management.MBeanInfo;
import javax.management.MBeanServerConnection;
import javax.management.ObjectName;
import javax.management.remote.JMXConnector;
import javax.management.remote.JMXConnectorFactory;
import javax.management.remote.JMXServiceURL;

public class JmxBridge {

    private static JMXConnector connector;
    private static MBeanServerConnection mbean;
    private static final PrintStream out;

    static {
        try {
            out = new PrintStream(System.out, true, "UTF-8");
        } catch (UnsupportedEncodingException e) {
            throw new RuntimeException(e);
        }
    }

    public static void main(String[] args) {
        String host = "localhost";
        int port = 9999;

        for (int i = 0; i < args.length; i++) {
            if ("--host".equals(args[i]) && i + 1 < args.length) {
                host = args[++i];
            } else if ("--port".equals(args[i]) && i + 1 < args.length) {
                port = Integer.parseInt(args[++i]);
            }
        }

        try {
            String url = "service:jmx:rmi:///jndi/rmi://" + host + ":" + port + "/jmxrmi";
            connector = JMXConnectorFactory.connect(new JMXServiceURL(url));
            mbean = connector.getMBeanServerConnection();
            out.println("{\"status\":\"connected\"}");
        } catch (Exception e) {
            out.println("{\"error\":" + jsonString("Connection failed: " + e.getMessage()) + "}");
            System.exit(1);
        }

        try (BufferedReader reader = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                line = line.trim();
                if (line.isEmpty()) continue;
                handleCommand(line);
            }
        } catch (Exception e) {
            // stdin closed, exit gracefully
        } finally {
            close();
        }
    }

    private static void handleCommand(String line) {
        try {
            String cmd = extractString(line, "cmd");
            if (cmd == null) {
                out.println("{\"error\":\"missing cmd field\"}");
                return;
            }

            String id = extractString(line, "id");
            String idPrefix = id != null ? "\"id\":" + id + "," : "";

            switch (cmd) {
                case "queryMBeans":
                    handleQueryMBeans(line, idPrefix);
                    break;
                case "getAttribute":
                    handleGetAttribute(line, idPrefix);
                    break;
                case "listDomains":
                    handleListDomains(idPrefix);
                    break;
                case "getAttributes":
                    handleGetAttributes(line, idPrefix);
                    break;
                case "quit":
                    close();
                    System.exit(0);
                    break;
                default:
                    out.println("{" + idPrefix + "\"error\":\"unknown command: " + cmd + "\"}");
            }
        } catch (Exception e) {
            out.println("{\"error\":" + jsonString(e.getMessage()) + "}");
        }
    }

    private static void handleQueryMBeans(String line, String idPrefix) {
        try {
            String pattern = extractString(line, "pattern");
            if (pattern == null) {
                out.println("{" + idPrefix + "\"error\":\"missing pattern\"}");
                return;
            }
            Set<ObjectName> names = mbean.queryNames(new ObjectName(pattern), null);
            StringBuilder sb = new StringBuilder();
            sb.append("{").append(idPrefix).append("\"result\":[");
            boolean first = true;
            for (ObjectName name : names) {
                if (!first) sb.append(",");
                sb.append("{\"objectName\":").append(jsonString(name.toString())).append("}");
                first = false;
            }
            sb.append("]}");
            out.println(sb.toString());
        } catch (Exception e) {
            out.println("{" + idPrefix + "\"error\":" + jsonString(e.getMessage()) + "}");
        }
    }

    private static void handleListDomains(String idPrefix) {
        try {
            String[] domains = mbean.getDomains();
            StringBuilder sb = new StringBuilder();
            sb.append("{").append(idPrefix).append("\"result\":[");
            for (int i = 0; i < domains.length; i++) {
                if (i > 0) sb.append(",");
                sb.append(jsonString(domains[i]));
            }
            sb.append("]}");
            out.println(sb.toString());
        } catch (Exception e) {
            out.println("{" + idPrefix + "\"error\":" + jsonString(e.getMessage()) + "}");
        }
    }

    private static void handleGetAttributes(String line, String idPrefix) {
        try {
            String mbeanName = extractString(line, "mbean");
            if (mbeanName == null) {
                out.println("{" + idPrefix + "\"error\":\"missing mbean\"}");
                return;
            }
            ObjectName objName = new ObjectName(mbeanName);
            MBeanInfo info = mbean.getMBeanInfo(objName);
            MBeanAttributeInfo[] attrs = info.getAttributes();
            StringBuilder sb = new StringBuilder();
            sb.append("{").append(idPrefix).append("\"result\":{");
            boolean first = true;
            for (MBeanAttributeInfo attr : attrs) {
                if (!first) sb.append(",");
                sb.append(jsonString(attr.getName())).append(":");
                try {
                    Object value = mbean.getAttribute(objName, attr.getName());
                    if (value == null) {
                        sb.append("null");
                    } else if (value instanceof Number) {
                        sb.append(value.toString());
                    } else if (value instanceof Boolean) {
                        sb.append(value.toString());
                    } else {
                        sb.append(jsonString(value.toString()));
                    }
                } catch (Exception e) {
                    sb.append(jsonString("ERROR: " + e.getMessage()));
                }
                first = false;
            }
            sb.append("}}");
            out.println(sb.toString());
        } catch (Exception e) {
            out.println("{" + idPrefix + "\"error\":" + jsonString(e.getMessage()) + "}");
        }
    }

    private static void handleGetAttribute(String line, String idPrefix) {
        try {
            String mbeanName = extractString(line, "mbean");
            String attribute = extractString(line, "attribute");
            if (mbeanName == null || attribute == null) {
                out.println("{" + idPrefix + "\"error\":\"missing mbean or attribute\"}");
                return;
            }
            Object value = mbean.getAttribute(new ObjectName(mbeanName), attribute);
            String jsonValue;
            if (value == null) {
                jsonValue = "null";
            } else if (value instanceof Number) {
                jsonValue = value.toString();
            } else if (value instanceof Boolean) {
                jsonValue = value.toString();
            } else {
                jsonValue = jsonString(value.toString());
            }
            out.println("{" + idPrefix + "\"result\":" + jsonValue + "}");
        } catch (Exception e) {
            out.println("{" + idPrefix + "\"error\":" + jsonString(e.getMessage()) + "}");
        }
    }

    private static void close() {
        try {
            if (connector != null) connector.close();
        } catch (Exception ignored) {}
    }

    /** Extract string value for a given key. */
    private static String extractString(String json, String key) {
        String search = "\"" + key + "\"";
        int idx = json.indexOf(search);
        if (idx < 0) return null;
        idx = json.indexOf(':', idx + search.length());
        if (idx < 0) return null;
        idx++;
        // skip whitespace
        while (idx < json.length() && json.charAt(idx) == ' ') idx++;
        if (idx >= json.length()) return null;
        char c = json.charAt(idx);
        if (c == '"') {
            // string value
            int end = idx + 1;
            while (end < json.length()) {
                if (json.charAt(end) == '\\') {
                    end += 2;
                    continue;
                }
                if (json.charAt(end) == '"') break;
                end++;
            }
            return json.substring(idx + 1, end);
        } else if (Character.isDigit(c) || c == '-') {
            // number value - return as string
            int end = idx + 1;
            while (end < json.length() && (Character.isDigit(json.charAt(end)) || json.charAt(end) == '.')) end++;
            return json.substring(idx, end);
        }
        return null;
    }

    /** Escape string as JSON string. */
    private static String jsonString(String s) {
        if (s == null) return "null";
        StringBuilder sb = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"':  sb.append("\\\""); break;
                case '\\': sb.append("\\\\"); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                default:   sb.append(c);
            }
        }
        sb.append("\"");
        return sb.toString();
    }
}
