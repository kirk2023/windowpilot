using System;
using System.Windows.Automation;

class TabActivate {
    static void Main(string[] a) {
        int hwnd = int.Parse(a[0]);
        int idx = int.Parse(a[1]);

        var cond = new PropertyCondition(AutomationElement.NativeWindowHandleProperty, hwnd);
        var el = AutomationElement.RootElement.FindFirst(TreeScope.Descendants, cond);
        if (el == null) return;

        try {
            var winPattern = el.GetCurrentPattern(WindowPattern.Pattern) as WindowPattern;
            if (winPattern != null) winPattern.SetWindowVisualState(WindowVisualState.Normal);
        } catch {}

        AutomationElement target = null;

        // Strategy 1: Tab container children (Edge/Chrome with proper UIA)
        var tabCond = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Tab);
        var tabContainer = el.FindFirst(TreeScope.Descendants, tabCond);
        if (tabContainer != null) {
            var tiCond = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.TabItem);
            var tabs = tabContainer.FindAll(TreeScope.Children, tiCond);
            if (tabs.Count > idx) target = tabs[idx];
        }

        // Strategy 2: All TabItem descendants, filter by Y position
        // Real browser tabs are in the tab strip (top ~80px of window area)
        if (target == null) {
            var tiCond = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.TabItem);
            var allTabs = el.FindAll(TreeScope.Descendants, tiCond);
            System.Windows.Rect winRect = el.Current.BoundingRectangle;
            double topThreshold = winRect.Top + 80;
            int tabIdx = 0;
            foreach (AutomationElement item in allTabs) {
                System.Windows.Rect r = item.Current.BoundingRectangle;
                string name = item.Current.Name;
                if (string.IsNullOrWhiteSpace(name) || name == "New Tab") continue;
                if (r.Top > topThreshold) continue;
                if (tabIdx == idx) { target = item; break; }
                tabIdx++;
            }
        }

        if (target != null) {
            var sp = target.GetCurrentPattern(SelectionItemPattern.Pattern) as SelectionItemPattern;
            if (sp != null) { sp.Select(); return; }
            var inv = target.GetCurrentPattern(InvokePattern.Pattern) as InvokePattern;
            if (inv != null) inv.Invoke();
        }
    }
}
