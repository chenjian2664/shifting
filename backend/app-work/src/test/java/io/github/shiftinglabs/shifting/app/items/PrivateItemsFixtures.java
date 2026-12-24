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
package io.github.shiftinglabs.shifting.app.items;

import org.springframework.beans.factory.ObjectProvider;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

public final class PrivateItemsFixtures
{
    private PrivateItemsFixtures() {}

    /** For tests whose repository is private, where nothing is closed. */
    public static ObjectProvider<PrivateItems> nothingClosed()
    {
        PrivateItems items = mock(PrivateItems.class);
        when(items.tellable(any())).thenReturn(_ -> true);
        when(items.tellable(any(), anyList())).thenAnswer(call -> call.getArgument(1));
        when(items.brought(any())).thenReturn(_ -> true);
        when(items.closed(any())).thenReturn(true);
        return provider(items);
    }

    public static ObjectProvider<PrivateItems> provider(PrivateItems items)
    {
        ObjectProvider<PrivateItems> provider = mock();
        when(provider.getObject()).thenReturn(items);
        return provider;
    }
}
